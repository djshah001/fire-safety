import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CalendarDays,
  ExternalLink,
  Filter,
  Loader2,
  MapPin,
  Plus,
  ShieldCheck,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import { ProjectLocationPicker } from '@/components/site-layout/ProjectLocationPicker';
import { MutationRetryAlert } from '@/components/feedback/MutationRetryAlert';
import {
  cancelPunchItem,
  closePunchItem,
  createPunchItem,
  projectInspectionsQueryOptions,
  projectPunchItemsQueryOptions,
  projectTestReportsQueryOptions,
  rectifyPunchItem,
  type ProjectPunchItem,
  type PunchSeverity,
  type PunchStatus,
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
import { projectPrivateFileDownloadUrl } from '@/api/projects';
import { PrivateProjectFileInput } from '../components/PrivateProjectFileInput';
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';

const severityBadges: Record<
  PunchSeverity,
  { label: string; tone: SemanticTone }
> = {
  critical: { label: 'Critical', tone: 'danger' },
  major: { label: 'Major', tone: 'attention' },
  minor: { label: 'Minor', tone: 'neutral' },
};

const statusBadges: Record<
  PunchStatus,
  { label: string; tone: SemanticTone }
> = {
  open: { label: 'Open', tone: 'danger' },
  assigned: { label: 'Assigned', tone: 'attention' },
  rectified: { label: 'Rectified (Pending Review)', tone: 'progress' },
  verified_closed: { label: 'Closed', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export function PunchItemsTab({
  projectId,
  members,
}: {
  projectId: string;
  members: Array<{ userId: string; name: string; email: string }>;
}) {
  const queryClient = useQueryClient();
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Dialog states
  const [isLogOpen, setIsLogOpen] = useState(false);
  const [rectifyingItem, setRectifyingItem] =
    useState<ProjectPunchItem | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ProjectPunchItem | null>(
    null,
  );
  const [cancelReason, setCancelReason] = useState('');
    useState<ProjectPunchItem | null>(null);
  const [closingItem, setClosingItem] = useState<ProjectPunchItem | null>(null);

  // Form states for creating punch item
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [projectStructureId, setProjectStructureId] = useState<string | null>(null);
  const [projectFloorId, setProjectFloorId] = useState<string | null>(null);
  const [severity, setSeverity] = useState<PunchSeverity>('major');
  const [assignedUserId, setAssignedUserId] = useState<string>('none');
  const [dueDate, setDueDate] = useState('');
  const [photoFileId, setPhotoFileId] = useState<string | null>(null);

  // Form states for rectification
  const [rectificationNotes, setRectificationNotes] = useState('');
  const [rectificationPhotoFileId, setRectificationPhotoFileId] = useState<string | null>(null);

  // Form states for closing
  const [closureStatus, setClosureStatus] = useState<
    'verified_closed' | 'assigned'
  >('verified_closed');
  const [closureRemarks, setClosureRemarks] = useState('');
  const [retestInspectionId, setRetestInspectionId] = useState<string>('none');
  const [retestTestReportId, setRetestTestReportId] = useState<string>('none');

  const punchItemsQuery = useQuery(
    projectPunchItemsQueryOptions(projectId, {
      severity:
        severityFilter === 'all'
          ? undefined
          : (severityFilter as PunchSeverity),
      status: statusFilter === 'all' ? undefined : (statusFilter as PunchStatus),
    }),
  );
  const inspectionsQuery = useQuery({
    ...projectInspectionsQueryOptions(projectId),
    enabled: Boolean(closingItem),
  });
  const testReportsQuery = useQuery({
    ...projectTestReportsQueryOptions(projectId),
    enabled: Boolean(closingItem),
  });

  const createMutation = useMutation({
    mutationFn: (payload: {
      title: string;
      description: string;
      location: string;
      severity: PunchSeverity;
      assignedToUserId?: string | null;
      dueDate?: string | null;
      photoFileId?: string | null;
      photoUrl?: string | null;
      projectStructureId?: string | null;
      projectFloorId?: string | null;
    }) => createPunchItem(projectId, payload),
    onSuccess: () => {
      toast.success('Punch item logged successfully');
      setIsLogOpen(false);
      setTitle('');
      setDescription('');
      setLocation('');
      setProjectStructureId(null);
      setProjectFloorId(null);
      setPhotoFileId(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'punch-items'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to log punch item'));
    },
  });

  const rectifyMutation = useMutation({
    mutationFn: (payload: {
      itemId: string;
      data: {
        rectificationNotes: string;
        rectificationPhotoFileId?: string | null;
        rectificationPhotoUrl?: string | null;
      };
    }) => rectifyPunchItem(projectId, payload.itemId, payload.data),
    onSuccess: () => {
      toast.success('Punch item marked as rectified');
      setRectifyingItem(null);
      setRectificationNotes('');
      setRectificationPhotoFileId(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'punch-items'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to record rectification'));
    },
  });

  const closeMutation = useMutation({
    mutationFn: (payload: {
      itemId: string;
      data: {
        closureRemarks: string;
        status: 'verified_closed' | 'assigned';
        retestInspectionId?: string | null;
        retestTestReportId?: string | null;
      };
    }) => closePunchItem(projectId, payload.itemId, payload.data),
    onSuccess: () => {
      toast.success('Punch item closure recorded');
      setClosingItem(null);
      setClosureRemarks('');
      setRetestInspectionId('none');
      setRetestTestReportId('none');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'punch-items'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to close punch item'));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (payload: { itemId: string; cancellationReason: string }) =>
      cancelPunchItem(projectId, payload.itemId, {
        cancellationReason: payload.cancellationReason,
      }),
    onSuccess: () => {
      toast.success('Punch item cancelled');
      setCancelTarget(null);
      setCancelReason('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'punch-items'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to cancel punch item'));
    },
  });

  const punchItems = punchItemsQuery.data ?? [];
  const hasFilters = severityFilter !== 'all' || statusFilter !== 'all';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight">
            Snag List & Punch Items
          </h2>
          <p className="text-xs text-muted-foreground">
            Track site defects, rectification assignments, and independent
            re-test verification sign-offs.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 gap-1.5 text-xs"
          onClick={() => setIsLogOpen(true)}
        >
          <Plus className="size-3.5" />
          Log Punch Item
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 p-3">
        <Filter className="size-4 text-muted-foreground" />
        <span className="text-xs font-semibold text-muted-foreground">
          Filters:
        </span>
        <Select value={severityFilter} onValueChange={setSeverityFilter}>
          <SelectTrigger className="h-8 w-[140px] text-xs">
            <SelectValue placeholder="Severity" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              All Severities
            </SelectItem>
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

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-8 w-[160px] text-xs">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all" className="text-xs">
              All Statuses
            </SelectItem>
            <SelectItem value="open" className="text-xs">
              Open
            </SelectItem>
            <SelectItem value="assigned" className="text-xs">
              Assigned
            </SelectItem>
            <SelectItem value="rectified" className="text-xs">
              Rectified
            </SelectItem>
            <SelectItem value="verified_closed" className="text-xs">
              Closed
            </SelectItem>
          </SelectContent>
        </Select>

        {hasFilters && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 text-xs text-muted-foreground"
            onClick={() => {
              setSeverityFilter('all');
              setStatusFilter('all');
            }}
          >
            <X className="mr-1 size-3.5" />
            Clear
          </Button>
        )}
      </div>

      {punchItems.length === 0 ? (
        <div className="rounded-md border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-semibold text-foreground">
            No punch items found
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {hasFilters
              ? 'No snags match your active severity or status filter.'
              : 'All installation snags and defects are resolved, or none have been logged yet.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {hasFilters && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => {
                  setSeverityFilter('all');
                  setStatusFilter('all');
                }}
              >
                Clear Filters
              </Button>
            )}
            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => setIsLogOpen(true)}
            >
              <Plus className="mr-1.5 size-3.5" />
              Log Punch Item
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {punchItems.map((item) => {
            const sevBadge = severityBadges[item.severity] ?? {
              label: item.severity,
              tone: 'neutral' as SemanticTone,
            };
            const statBadge = statusBadges[item.status] ?? {
              label: item.status,
              tone: 'neutral' as SemanticTone,
            };

            return (
              <Card key={item.id} className="flex flex-col justify-between">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-semibold text-primary tabular-nums">
                        {item.itemNumber}
                      </p>
                      <CardTitle className="mt-0.5 text-sm font-semibold">
                        {item.title}
                      </CardTitle>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-medium',
                          SEMANTIC_BADGE_CLASSES[sevBadge.tone],
                        )}
                      >
                        {sevBadge.label}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-medium',
                          SEMANTIC_BADGE_CLASSES[statBadge.tone],
                        )}
                      >
                        {statBadge.label}
                      </Badge>
                    </div>
                  </div>
                  <CardDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs">
                    <span className="flex items-center gap-1">
                      <MapPin className="size-3" />
                      {item.location}
                    </span>
                    {item.assignedToName && (
                      <span className="flex items-center gap-1">
                        <User className="size-3" />
                        {item.assignedToName}
                      </span>
                    )}
                    {item.dueDate && (
                      <span className="flex items-center gap-1 font-mono tabular-nums">
                        <CalendarDays className="size-3" />
                        Due: {item.dueDate}
                      </span>
                    )}
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    {item.description}
                  </p>
                  {(item.sourceInspectionId ||
                    item.sourceTestReportId ||
                    item.retestInspectionId ||
                    item.retestTestReportId) && (
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {item.sourceInspectionId && (
                        <Badge
                          variant="outline"
                          className={cn(
                            'rounded-md px-1.5 py-0 text-xs',
                            SEMANTIC_BADGE_CLASSES.attention,
                          )}
                        >
                          Linked to Failed Inspection
                        </Badge>
                      )}
                      {item.sourceTestReportId && (
                        <Badge
                          variant="outline"
                          className={cn(
                            'rounded-md px-1.5 py-0 text-xs',
                            SEMANTIC_BADGE_CLASSES.attention,
                          )}
                        >
                          Linked to Failed Test Report
                        </Badge>
                      )}
                      {(item.retestInspectionId || item.retestTestReportId) && (
                        <Badge
                          variant="outline"
                          className={cn(
                            'rounded-md px-1.5 py-0 text-xs',
                            SEMANTIC_BADGE_CLASSES.success,
                          )}
                        >
                          Re-Test Verified
                        </Badge>
                      )}
                    </div>
                  )}

                  {item.rectificationNotes && (
                    <div className="space-y-1 rounded-md border bg-muted/40 p-2.5 text-xs">
                      <p className="font-medium text-foreground">
                        Rectification Details:
                      </p>
                      <p className="text-muted-foreground">
                        {item.rectificationNotes}
                      </p>
                      {(item.rectificationPhotoFileId || item.rectificationPhotoUrl) && (
                        <a
                          href={
                            item.rectificationPhotoFileId
                              ? projectPrivateFileDownloadUrl(projectId, item.rectificationPhotoFileId)
                              : item.rectificationPhotoUrl!
                          }
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-primary hover:underline"
                        >
                          <ExternalLink className="size-3" />
                          View Rectification Photo
                        </a>
                      )}
                    </div>
                  )}

                  {item.closureRemarks && (
                    <div className="rounded-md border border-emerald-500/20 bg-emerald-500/5 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                      <p className="font-medium">Closure Verification:</p>
                      <p className="mt-0.5 text-xs">{item.closureRemarks}</p>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    {item.status !== 'verified_closed' &&
                      item.status !== 'cancelled' && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs"
                          onClick={() => {
                            setRectifyingItem(item);
                            setRectificationNotes(
                              item.rectificationNotes ?? '',
                            );
                            setRectificationPhotoFileId(
                              item.rectificationPhotoFileId ?? null,
                            );
                          }}
                        >
                          <Wrench className="mr-1 size-3.5" />
                          Rectify
                        </Button>
                      )}
                    {item.status !== 'verified_closed' &&
                      item.status !== 'cancelled' && (
                        <Button
                          variant="default"
                          size="sm"
                          className="h-8 text-xs"
                          onClick={() => {
                            setClosingItem(item);
                            setClosureRemarks(item.closureRemarks ?? '');
                            setRetestInspectionId('none');
                            setRetestTestReportId('none');
                          }}
                        >
                          <ShieldCheck className="mr-1 size-3.5" />
                          Verify & Close
                        </Button>
                      )}
                    {item.status !== 'verified_closed' &&
                      item.status !== 'cancelled' && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 text-xs text-destructive hover:text-destructive"
                          onClick={() => {
                            setCancelTarget(item);
                            setCancelReason('');
                          }}
                        >
                          <Ban className="mr-1 size-3.5" />
                          Cancel
                        </Button>
                      )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Log Punch Item Sheet */}
      <Sheet open={isLogOpen} onOpenChange={setIsLogOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Log Punch Item / Snag
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record an installation defect or snag requiring rectification.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-3.5 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Title *</Label>
              <Input
                className="h-9 text-sm"
                placeholder="e.g. Loose flange bolts on 3rd floor riser"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Description *</Label>
              <Textarea
                rows={2}
                className="text-sm"
                placeholder="Detailed description of defect and required corrective action..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Location *</Label>
              <Input
                className="h-9 text-sm"
                placeholder="e.g. Block B, Shaft 2, Level 3"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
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

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Severity</Label>
                <Select
                  value={severity}
                  onValueChange={(val) => setSeverity(val as PunchSeverity)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="critical" className="text-xs">
                      Critical (Blocks Handover)
                    </SelectItem>
                    <SelectItem value="major" className="text-xs">
                      Major (Blocks Handover)
                    </SelectItem>
                    <SelectItem value="minor" className="text-xs">
                      Minor
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Assignee</Label>
                <SearchableSelect
                  value={assignedUserId}
                  onValueChange={setAssignedUserId}
                  placeholder="Unassigned"
                  searchPlaceholder="Search project member..."
                  options={[
                    { value: 'none', label: 'Unassigned' },
                    ...members.map((m) => ({
                      value: m.userId,
                      label: m.name,
                    })),
                  ]}
                  triggerClassName="h-9 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Due Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <PrivateProjectFileInput
                  projectId={projectId}
                  category="punch_photo"
                  label="Defect Photo (Optional)"
                  fileId={photoFileId}
                  onFileIdChange={setPhotoFileId}
                />
              </div>
            </div>

            {createMutation.isError && (
              <MutationRetryAlert
                error={createMutation.error}
                isPending={createMutation.isPending}
                onRetry={() =>
                  createMutation.mutate({
                    title: title.trim(),
                    description: description.trim(),
                    location: location.trim(),
                    severity,
                    assignedToUserId:
                      assignedUserId === 'none' ? null : assignedUserId,
                    dueDate: dueDate || null,
                    photoFileId: photoFileId || null,
                    projectStructureId,
                    projectFloorId,
                  })
                }
              />
            )}
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setIsLogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !title.trim() ||
                !description.trim() ||
                !location.trim() ||
                createMutation.isPending
              }
              onClick={() => {
                createMutation.mutate({
                  title: title.trim(),
                  description: description.trim(),
                  location: location.trim(),
                  severity,
                  assignedToUserId:
                    assignedUserId === 'none' ? null : assignedUserId,
                  dueDate: dueDate || null,
                  photoFileId: photoFileId || null,
                  projectStructureId,
                  projectFloorId,
                });
              }}
            >
              {createMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createMutation.isPending ? 'Logging...' : 'Log Punch Item'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Rectify Sheet */}
      <Sheet
        open={Boolean(rectifyingItem)}
        onOpenChange={(open) => !open && setRectifyingItem(null)}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-lg"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Mark as Rectified
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record corrective work completed for{' '}
              <span className="font-mono">{rectifyingItem?.itemNumber}</span>.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Rectification Notes
              </Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder="Describe corrective actions taken (e.g. tightened bolts to 85 Nm torque)..."
                value={rectificationNotes}
                onChange={(e) => setRectificationNotes(e.target.value)}
              />
            </div>

            <PrivateProjectFileInput
              projectId={projectId}
              category="punch_photo"
              label="Rectification Photo (Optional)"
              fileId={rectificationPhotoFileId}
              onFileIdChange={setRectificationPhotoFileId}
            />

            {rectifyMutation.isError && rectifyingItem && (
              <MutationRetryAlert
                error={rectifyMutation.error}
                isPending={rectifyMutation.isPending}
                onRetry={() =>
                  rectifyMutation.mutate({
                    itemId: rectifyingItem.id,
                    data: {
                      rectificationNotes: rectificationNotes.trim(),
                      rectificationPhotoFileId:
                        rectificationPhotoFileId || null,
                    },
                  })
                }
              />
            )}
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setRectifyingItem(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={!rectificationNotes.trim() || rectifyMutation.isPending}
              onClick={() => {
                if (!rectifyingItem) return;
                rectifyMutation.mutate({
                  itemId: rectifyingItem.id,
                  data: {
                    rectificationNotes: rectificationNotes.trim(),
                    rectificationPhotoFileId: rectificationPhotoFileId || null,
                  },
                });
              }}
            >
              {rectifyMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {rectifyMutation.isPending
                ? 'Saving...'
                : 'Submit Rectification'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Verify & Close Sheet */}
      <Sheet
        open={Boolean(closingItem)}
        onOpenChange={(open) => !open && setClosingItem(null)}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-lg"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Verify & Sign Off Punch Item
            </SheetTitle>
            <SheetDescription className="text-xs">
              Independent verification for{' '}
              <span className="font-mono">{closingItem?.itemNumber}</span>.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Verification Outcome
              </Label>
              <Select
                value={closureStatus}
                onValueChange={(val) =>
                  setClosureStatus(val as typeof closureStatus)
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="verified_closed" className="text-xs">
                    Verified & Closed (Satisfactory)
                  </SelectItem>
                  <SelectItem value="assigned" className="text-xs">
                    Rejected Rectification (Re-assign)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {closingItem &&
              (closingItem.sourceInspectionId ||
                closingItem.sourceTestReportId) &&
              (closingItem.severity === 'critical' ||
                closingItem.severity === 'major') &&
              closureStatus === 'verified_closed' && (
                <div className="space-y-2.5 rounded-md border bg-muted/30 p-3">
                  <p className="text-xs font-semibold text-foreground">
                    Verified Retest Required *
                  </p>
                  <p className="text-xs text-muted-foreground">
                    This {closingItem.severity} punch item originated from a
                    failed quality record. Link a passed re-inspection or
                    verified passing re-test report before closing.
                  </p>
                  {closingItem.sourceInspectionId && (
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold">
                        Passed Re-Inspection
                      </Label>
                      <SearchableSelect
                        value={retestInspectionId}
                        onValueChange={setRetestInspectionId}
                        placeholder="Select passed re-inspection"
                        searchPlaceholder="Search inspection..."
                        options={[
                          {
                            value: 'none',
                            label: 'Select passed re-inspection...',
                          },
                          ...(inspectionsQuery.data ?? [])
                            .filter(
                              (ins) =>
                                ins.status === 'passed' &&
                                ins.id !== closingItem.sourceInspectionId,
                            )
                            .map((ins) => ({
                              value: ins.id,
                              label: `${ins.inspectionNumber} - ${ins.title}`,
                              meta: ins.inspectionDate,
                            })),
                        ]}
                        triggerClassName="h-8 text-xs"
                      />
                    </div>
                  )}
                  {closingItem.sourceTestReportId && (
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold">
                        Verified Passing Re-Test Report
                      </Label>
                      <SearchableSelect
                        value={retestTestReportId}
                        onValueChange={setRetestTestReportId}
                        placeholder="Select verified passing test report"
                        searchPlaceholder="Search test report..."
                        options={[
                          {
                            value: 'none',
                            label: 'Select verified passing test...',
                          },
                          ...(testReportsQuery.data ?? [])
                            .filter(
                              (tr) =>
                                tr.status === 'verified' &&
                                tr.parameters?.result !== 'fail' &&
                                tr.id !== closingItem.sourceTestReportId,
                            )
                            .map((tr) => ({
                              value: tr.id,
                              label: `${tr.reportNumber} - ${tr.testLocation}`,
                              meta: tr.testDate,
                            })),
                        ]}
                        triggerClassName="h-8 text-xs"
                      />
                    </div>
                  )}
                </div>
              )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Closure Remarks</Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder="Verification notes or reasons for re-assignment..."
                value={closureRemarks}
                onChange={(e) => setClosureRemarks(e.target.value)}
              />
            </div>
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setClosingItem(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !closureRemarks.trim() ||
                closeMutation.isPending ||
                Boolean(
                  closingItem &&
                    (closingItem.sourceInspectionId ||
                      closingItem.sourceTestReportId) &&
                    (closingItem.severity === 'critical' ||
                      closingItem.severity === 'major') &&
                    closureStatus === 'verified_closed' &&
                    retestInspectionId === 'none' &&
                    retestTestReportId === 'none',
                )
              }
              onClick={() => {
                if (!closingItem) return;
                closeMutation.mutate({
                  itemId: closingItem.id,
                  data: {
                    closureRemarks: closureRemarks.trim(),
                    status: closureStatus,
                    retestInspectionId:
                      retestInspectionId !== 'none' ? retestInspectionId : null,
                    retestTestReportId:
                      retestTestReportId !== 'none' ? retestTestReportId : null,
                  },
                });
              }}
            >
              {closeMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {closeMutation.isPending ? 'Saving...' : 'Confirm Sign Off'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Cancel Punch Item Dialog */}
      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => !open && setCancelTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Cancel Punch Item
            </DialogTitle>
            <DialogDescription className="font-mono text-xs tabular-nums">
              {cancelTarget?.itemNumber}: {cancelTarget?.title}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="punch-cancel-reason" className="text-xs font-semibold">
              Cancellation Reason * (min 3 chars)
            </Label>
            <Textarea
              id="punch-cancel-reason"
              rows={3}
              className="text-sm"
              placeholder="Explain why this snag entry is voided..."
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
                cancelReason.trim().length < 3 || cancelMutation.isPending
              }
              onClick={() =>
                cancelTarget &&
                cancelMutation.mutate({
                  itemId: cancelTarget.id,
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
