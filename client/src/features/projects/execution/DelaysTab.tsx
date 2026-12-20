import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Loader2, Plus, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  cancelExecutionEntity,
  createProjectDelay,
  projectDelaysQuery,
  projectMilestonesQuery,
  reverseProjectDelayCascade,
  reviewProjectDelay,
  type DelayStatus,
  type ProjectDelay,
} from '@/api/execution';
import { PrivateProjectFileInput } from '../components/PrivateProjectFileInput';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { cn } from '@/lib/utils';
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';

const delayStatusBadges: Record<
  DelayStatus,
  { label: string; tone: SemanticTone }
> = {
  reported: { label: 'Reported', tone: 'attention' },
  under_review: { label: 'Under Review', tone: 'progress' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function addDaysToIsoDate(dateStr: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !Number.isFinite(days)) return '';
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(days));
  return dt.toISOString().slice(0, 10);
}

const reasonLabels: Record<string, string> = {
  client_delay: 'Client Site Clearance',
  site_access: 'Site Access Restriction',
  material_unavailability: 'Material Shortage',
  contractor_delay: 'Civil Contractor Delay',
  force_majeure: 'Force Majeure / Weather',
  design_clarification: 'Design Clarification',
  other: 'Other Obstacle',
};

export function DelaysTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const delaysQuery = useQuery(projectDelaysQuery(projectId));
  const milestonesQuery = useQuery(projectMilestonesQuery(projectId));

  // Dialogs
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [selectedDelay, setSelectedDelay] = useState<ProjectDelay | null>(null);
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject'>(
    'approve',
  );
  const [reviewNotes, setReviewNotes] = useState('');
  const [cascadeSchedule, setCascadeSchedule] = useState(true);

  // Form states
  const [reasonCategory, setReasonCategory] = useState('client_delay');
  const [responsibleParty, setResponsibleParty] = useState('customer');
  const [affectedMilestoneId, setAffectedMilestoneId] =
    useState<string>('none');
  const [delayDays, setDelayDays] = useState('5');
  const [originalTargetDate, setOriginalTargetDate] = useState('');
  const [revisedTargetDate, setRevisedTargetDate] = useState('');
  const [impactDescription, setImpactDescription] = useState('');
  const [mitigationPlan, setMitigationPlan] = useState('');
  const [isEotRequest, setIsEotRequest] = useState(false);
  const [eotEvidenceFileId, setEotEvidenceFileId] = useState<string | null>(null);
  const [reverseTarget, setReverseTarget] = useState<ProjectDelay | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [cancelTarget, setCancelTarget] = useState<ProjectDelay | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const createDelayMutation = useMutation({
    mutationFn: (input: Parameters<typeof createProjectDelay>[1]) =>
      createProjectDelay(projectId, input),
    onSuccess: () => {
      toast.success('Site delay logged successfully');
      setReportDialogOpen(false);
      setAffectedMilestoneId('none');
      setImpactDescription('');
      setMitigationPlan('');
      setIsEotRequest(false);
      setEotEvidenceFileId(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'delays'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to log site delay'));
    },
  });

  const reviewDelayMutation = useMutation({
    mutationFn: (input: {
      action: 'approve' | 'reject';
      reviewNotes: string;
      cascadeSchedule?: boolean;
    }) => reviewProjectDelay(projectId, selectedDelay!.id, input),
    onSuccess: () => {
      toast.success(
        reviewAction === 'approve'
          ? 'Delay impact approved'
          : 'Delay claim rejected',
      );
      setReviewDialogOpen(false);
      setReviewNotes('');
      setCascadeSchedule(true);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'delays'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'milestones'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'tasks'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to review delay'));
    },
  });

  const reverseCascadeMutation = useMutation({
    mutationFn: (input: { delayId: string; reason: string }) =>
      reverseProjectDelayCascade(projectId, input.delayId, { reason: input.reason }),
    onSuccess: () => {
      toast.success('Delay schedule cascade reversed');
      setReverseTarget(null);
      setReverseReason('');
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'delays'] });
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'milestones'] });
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'tasks'] });
      queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to reverse delay cascade'));
    },
  });

  const cancelDelayMutation = useMutation({
    mutationFn: (input: { delayId: string; cancellationReason: string }) =>
      cancelExecutionEntity(projectId, 'delays', input.delayId, {
        cancellationReason: input.cancellationReason,
      }),
    onSuccess: () => {
      toast.success('Delay notice cancelled');
      setCancelTarget(null);
      setCancelReason('');
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'delays'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to cancel delay notice'));
    },
  });

  const delays = delaysQuery.data || [];
  const milestones = milestonesQuery.data || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            Project Delays & Obstacles
          </h2>
          <p className="text-xs text-muted-foreground">
            Audited records of client clearances, material shortages, and
            cascading schedule impact adjustments.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 text-xs"
          onClick={() => setReportDialogOpen(true)}
        >
          <Plus className="mr-1.5 size-3.5" />
          Report Delay
        </Button>
      </div>

      {delays.length === 0 ? (
        <div className="rounded-md border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-semibold text-foreground">
            No site delays reported
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Schedule is tracking against the current baseline. Log an obstacle
            to formally assess schedule impact.
          </p>
          <Button
            size="sm"
            className="mt-4 h-8 text-xs"
            onClick={() => setReportDialogOpen(true)}
          >
            <Plus className="mr-1.5 size-3.5" />
            Report Delay
          </Button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border bg-card">
          <Table>
            <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
              <TableRow>
                <TableHead className="px-3 py-2 text-xs">Delay Number</TableHead>
                <TableHead className="px-3 py-2 text-xs">Category</TableHead>
                <TableHead className="px-3 py-2 text-xs">Responsible</TableHead>
                <TableHead className="px-3 py-2 text-xs">Days Impact</TableHead>
                <TableHead className="px-3 py-2 text-xs">Target Revised</TableHead>
                <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                <TableHead className="px-3 py-2 text-xs">Reported By</TableHead>
                <TableHead className="px-3 py-2 text-right text-xs">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {delays.map((delay) => {
                const badge = delayStatusBadges[delay.status] || {
                  label: delay.status,
                  tone: 'neutral' as SemanticTone,
                };
                return (
                  <TableRow
                    key={delay.id}
                    className="transition-colors duration-150 hover:bg-muted/40"
                  >
                    <TableCell className="px-3 py-2 font-mono text-xs font-semibold text-primary tabular-nums">
                      {delay.delayNumber}
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      <span className="text-xs font-medium">
                        {reasonLabels[delay.reasonCategory] ||
                          delay.reasonCategory}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs capitalize">
                      <Badge
                        variant="outline"
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-medium capitalize',
                          SEMANTIC_BADGE_CLASSES.neutral,
                        )}
                      >
                        {delay.responsibleParty.replaceAll('_', ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                      +{delay.delayDays} days
                    </TableCell>
                    <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                      <div className="flex items-center gap-1 text-muted-foreground">
                        <span>{delay.originalTargetDate}</span>
                        <span>→</span>
                        <span className="font-semibold text-foreground">
                          {delay.revisedTargetDate}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className={cn(
                            'rounded-md px-2 py-0.5 text-xs font-medium',
                            SEMANTIC_BADGE_CLASSES[badge.tone],
                          )}
                        >
                          {badge.label}
                        </Badge>
                        {delay.cascadeApplied && (
                          <Badge
                            variant="outline"
                            className={cn(
                              'rounded-md px-1.5 py-0 text-xs',
                              delay.isReversed
                                ? SEMANTIC_BADGE_CLASSES.neutral
                                : SEMANTIC_BADGE_CLASSES.progress,
                            )}
                          >
                            {delay.isReversed
                              ? 'Cascade Reversed'
                              : 'Schedule Cascaded'}
                          </Badge>
                        )}
                        {delay.isEotRequest && (
                          <Badge
                            variant="outline"
                            className={cn(
                              'rounded-md px-1.5 py-0 text-xs',
                              SEMANTIC_BADGE_CLASSES.attention,
                            )}
                          >
                            {delay.eotApprovedAt ? 'EOT Approved' : 'EOT Request'}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                      {delay.reportedByName}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {(delay.status === 'reported' ||
                            delay.status === 'under_review') && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => {
                                setSelectedDelay(delay);
                                setReviewDialogOpen(true);
                              }}
                            >
                              Review
                            </Button>
                          )}
                          {delay.status === 'approved' &&
                            delay.cascadeApplied &&
                            !delay.isReversed && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => {
                                  setReverseTarget(delay);
                                  setReverseReason('');
                                }}
                              >
                                <RotateCcw className="mr-1 size-3" />
                                Reverse
                              </Button>
                            )}
                          {delay.status !== 'cancelled' &&
                            (!delay.cascadeApplied || delay.isReversed) && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 text-xs text-destructive hover:text-destructive"
                                onClick={() => {
                                  setCancelTarget(delay);
                                  setCancelReason('');
                                }}
                              >
                                <Ban className="mr-1 size-3" />
                                Cancel
                              </Button>
                            )}
                          {delay.status !== 'reported' &&
                            delay.status !== 'under_review' &&
                            delay.reviewNotes && (
                              <span className="inline-block max-w-[140px] truncate text-xs text-muted-foreground">
                                {delay.reviewNotes}
                              </span>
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

      {/* Sheet: Report Delay */}
      <Sheet open={reportDialogOpen} onOpenChange={setReportDialogOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Report Site Delay
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record an obstacle and assess its impact on the schedule baseline.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-3.5 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Reason Category *</Label>
              <Select value={reasonCategory} onValueChange={setReasonCategory}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="client_delay" className="text-xs">
                    Client Site Handover Delay
                  </SelectItem>
                  <SelectItem value="site_access" className="text-xs">
                    Site Access / Entry Blocked
                  </SelectItem>
                  <SelectItem
                    value="material_unavailability"
                    className="text-xs"
                  >
                    Material / Transit Delay
                  </SelectItem>
                  <SelectItem value="contractor_delay" className="text-xs">
                    Civil / Electrical Contractor Stoppage
                  </SelectItem>
                  <SelectItem value="force_majeure" className="text-xs">
                    Force Majeure / Rain / Flood
                  </SelectItem>
                  <SelectItem value="design_clarification" className="text-xs">
                    Design Clarification Pending
                  </SelectItem>
                  <SelectItem value="other" className="text-xs">
                    Other Obstacle
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Responsible Party *
              </Label>
              <Select
                value={responsibleParty}
                onValueChange={setResponsibleParty}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="customer" className="text-xs">
                    Customer / Client
                  </SelectItem>
                  <SelectItem value="company" className="text-xs">
                    Company Internal
                  </SelectItem>
                  <SelectItem value="vendor" className="text-xs">
                    Vendor / Supplier
                  </SelectItem>
                  <SelectItem value="third_party" className="text-xs">
                    Third Party / Civil Authority
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Affected Milestone (Optional)
              </Label>
              <SearchableSelect
                value={affectedMilestoneId}
                onValueChange={setAffectedMilestoneId}
                placeholder="All open milestones / Project baseline"
                searchPlaceholder="Search milestone..."
                options={[
                  { value: 'none', label: 'All open milestones' },
                  ...milestones.map((ms) => ({
                    value: ms.id,
                    label: `${ms.milestoneNumber} - ${ms.name}`,
                    meta: `Due ${ms.targetDate}`,
                  })),
                ]}
                triggerClassName="h-9 text-xs"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="del-days" className="text-xs font-semibold">
                  Days *
                </Label>
                <Input
                  id="del-days"
                  type="number"
                  min="1"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={delayDays}
                  onChange={(e) => {
                    const nextDays = e.target.value;
                    setDelayDays(nextDays);
                    const computed = addDaysToIsoDate(
                      originalTargetDate,
                      Number(nextDays),
                    );
                    if (computed) setRevisedTargetDate(computed);
                  }}
                />
              </div>
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor="del-orig" className="text-xs font-semibold">
                  Original Target Date *
                </Label>
                <Input
                  id="del-orig"
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={originalTargetDate}
                  onChange={(e) => {
                    const nextOrig = e.target.value;
                    setOriginalTargetDate(nextOrig);
                    const computed = addDaysToIsoDate(
                      nextOrig,
                      Number(delayDays),
                    );
                    if (computed) setRevisedTargetDate(computed);
                  }}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="del-rev" className="text-xs font-semibold">
                Proposed Revised Target Date *
              </Label>
              <Input
                id="del-rev"
                type="date"
                className="h-9 font-mono text-xs tabular-nums"
                value={revisedTargetDate}
                onChange={(e) => setRevisedTargetDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="del-impact" className="text-xs font-semibold">
                Impact Description *
              </Label>
              <Textarea
                id="del-impact"
                rows={2}
                className="text-sm"
                placeholder="Explain how the critical path or specific milestone is impacted..."
                value={impactDescription}
                onChange={(e) => setImpactDescription(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="del-mitig" className="text-xs font-semibold">
                Mitigation Action Plan *
              </Label>
              <Textarea
                id="del-mitig"
                rows={2}
                className="text-sm"
                placeholder="Steps taken to recover lost time or expedite work..."
                value={mitigationPlan}
                onChange={(e) => setMitigationPlan(e.target.value)}
              />
            </div>

            <div className="flex items-start gap-2.5 rounded-md border bg-muted/30 p-3">
              <Checkbox
                id="del-eot"
                checked={isEotRequest}
                onCheckedChange={(checked) => setIsEotRequest(Boolean(checked))}
              />
              <label
                htmlFor="del-eot"
                className="cursor-pointer text-xs leading-snug"
              >
                Formal Extension of Time (EOT) request — management approval
                updates Contractual Completion Date & LD baseline
              </label>
            </div>

            {isEotRequest && (
              <PrivateProjectFileInput
                id="del-eot-file"
                projectId={projectId}
                category="eot_evidence"
                label="EOT Supporting Evidence (Optional)"
                fileId={eotEvidenceFileId}
                onFileIdChange={setEotEvidenceFileId}
              />
            )}
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReportDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !originalTargetDate ||
                !revisedTargetDate ||
                !impactDescription.trim() ||
                !mitigationPlan.trim() ||
                createDelayMutation.isPending
              }
              onClick={() =>
                createDelayMutation.mutate({
                  reasonCategory,
                  responsibleParty,
                  affectedMilestoneId:
                    affectedMilestoneId !== 'none' ? affectedMilestoneId : null,
                  delayDays: Number(delayDays) || 1,
                  originalTargetDate,
                  revisedTargetDate,
                  impactDescription: impactDescription.trim(),
                  mitigationPlan: mitigationPlan.trim(),
                  isEotRequest,
                  eotEvidenceFileId: isEotRequest ? eotEvidenceFileId : null,
                })
              }
            >
              {createDelayMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createDelayMutation.isPending ? 'Logging...' : 'Log Delay Notice'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Dialog: Review Delay */}
      <Dialog open={reviewDialogOpen} onOpenChange={setReviewDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Review Site Delay Claim
            </DialogTitle>
            <DialogDescription className="font-mono text-xs tabular-nums">
              {selectedDelay?.delayNumber}: +{selectedDelay?.delayDays} days
              requested
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Action</Label>
              <Select
                value={reviewAction}
                onValueChange={(val) =>
                  setReviewAction(val as 'approve' | 'reject')
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="approve" className="text-xs">
                    Approve Schedule Adjustment
                  </SelectItem>
                  <SelectItem value="reject" className="text-xs">
                    Reject Delay Claim
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {reviewAction === 'approve' && (
              <div className="flex items-start gap-2.5 rounded-md border bg-muted/30 p-3">
                <Checkbox
                  id="delay-cascade-check"
                  checked={cascadeSchedule}
                  onCheckedChange={(checked) =>
                    setCascadeSchedule(Boolean(checked))
                  }
                />
                <label
                  htmlFor="delay-cascade-check"
                  className="cursor-pointer text-xs leading-snug"
                >
                  Cascade{' '}
                  <span className="font-mono font-semibold tabular-nums">
                    +{selectedDelay?.delayDays ?? 0}d
                  </span>{' '}
                  schedule shift across affected milestones and dependent open
                  tasks
                </label>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="rev-notes" className="text-xs font-semibold">
                Review Decision Comments *
              </Label>
              <Textarea
                id="rev-notes"
                rows={3}
                className="text-sm"
                placeholder="Assessment of delay responsibility and formal response..."
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReviewDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              variant={reviewAction === 'approve' ? 'default' : 'destructive'}
              disabled={!reviewNotes.trim() || reviewDelayMutation.isPending}
              onClick={() =>
                reviewDelayMutation.mutate({
                  action: reviewAction,
                  reviewNotes: reviewNotes.trim(),
                  cascadeSchedule:
                    reviewAction === 'approve' ? cascadeSchedule : false,
                })
              }
            >
              {reviewDelayMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {reviewDelayMutation.isPending
                ? 'Processing...'
                : 'Confirm Decision'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Reverse Cascade */}
      <Dialog
        open={Boolean(reverseTarget)}
        onOpenChange={(open) => !open && setReverseTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Reverse Delay Schedule Cascade
            </DialogTitle>
            <DialogDescription className="font-mono text-xs tabular-nums">
              {reverseTarget?.delayNumber}: Restores shifted milestone & task
              dates.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="del-rev-reason" className="text-xs font-semibold">
              Reversal Reason * (min 3 chars)
            </Label>
            <Textarea
              id="del-rev-reason"
              rows={3}
              className="text-sm"
              placeholder="Explain why schedule shift is being reversed..."
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReverseTarget(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-9 text-xs"
              disabled={
                reverseReason.trim().length < 3 ||
                reverseCascadeMutation.isPending
              }
              onClick={() =>
                reverseTarget &&
                reverseCascadeMutation.mutate({
                  delayId: reverseTarget.id,
                  reason: reverseReason.trim(),
                })
              }
            >
              Confirm Reversal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Cancel Delay */}
      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => !open && setCancelTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Cancel Delay Notice
            </DialogTitle>
            <DialogDescription className="font-mono text-xs tabular-nums">
              {cancelTarget?.delayNumber}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="del-cancel-reason" className="text-xs font-semibold">
              Cancellation Reason * (min 3 chars)
            </Label>
            <Textarea
              id="del-cancel-reason"
              rows={3}
              className="text-sm"
              placeholder="Explain why this delay notice is voided..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCancelTarget(null)}
            >
              Keep
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-9 text-xs"
              disabled={
                cancelReason.trim().length < 3 || cancelDelayMutation.isPending
              }
              onClick={() =>
                cancelTarget &&
                cancelDelayMutation.mutate({
                  delayId: cancelTarget.id,
                  cancellationReason: cancelReason.trim(),
                })
              }
            >
              Confirm Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
