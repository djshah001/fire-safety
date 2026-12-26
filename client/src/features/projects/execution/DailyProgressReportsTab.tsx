import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Eye,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  RotateCw,
  Trash2,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import { uploadProjectPrivateFile } from '@/api/projects';
import { ProjectLocationPicker } from '@/components/site-layout/ProjectLocationPicker';
import { MutationRetryAlert } from '@/components/feedback/MutationRetryAlert';
import {
  createDailyReport,
  projectDailyReportQuery,
  projectDailyReportsQuery,
  projectTasksQuery,
  reviewDailyReport,
  type DailyReportStatus,
} from '@/api/execution';
import { stockBalancesQuery } from '@/api/inventory';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { UploadDropzone } from '@/components/shared/UploadDropzone';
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
import {
  compressSitePhoto,
  createSequentialCompressionQueue,
} from '@/lib/imageCompression';
import { cn } from '@/lib/utils';
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';
import {
  buildDprDraftStorageKey,
  clearDprDraft,
  loadDprDraft,
  saveDprDraft,
} from './dprDraftStorage';

export { buildDprDraftStorageKey, clearDprDraft, loadDprDraft, saveDprDraft };

type PhotoQueueItem = {
  localId: string;
  name: string;
  caption: string;
  originalBytes: number;
  finalBytes: number;
  idempotencyKey: string;
  status: 'compressing' | 'uploading' | 'uploaded' | 'failed';
  file?: File;
  uploadedFile?: { id: string; downloadUrl: string };
  errorMessage?: string;
};

const reportStatusBadges: Record<
  DailyReportStatus,
  { label: string; tone: SemanticTone }
> = {
  draft: { label: 'Draft', tone: 'neutral' },
  submitted: { label: 'Submitted', tone: 'progress' },
  approved: { label: 'Approved', tone: 'success' },
  returned: { label: 'Returned', tone: 'danger' },
};

export function DailyProgressReportsTab({
  projectId,
  onDirtyChange,
}: {
  projectId: string;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { data: currentUser } = useQuery(currentUserQuery);
  const userId = currentUser?.id ?? 'anon';
  const reportsQuery = useQuery(projectDailyReportsQuery(projectId));
  const tasksQuery = useQuery(projectTasksQuery(projectId));
  const siteBalancesQuery = useQuery({
    ...stockBalancesQuery({ locationType: 'site', projectId }),
    enabled: Boolean(projectId),
  });

  // Selection & Details Sheet
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const detailQuery = useQuery(
    projectDailyReportQuery(projectId, selectedReportId || undefined),
  );

  // Modals
  const [newReportDialogOpen, setNewReportDialogOpen] = useState(false);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [reviewAction, setReviewAction] = useState<'approve' | 'return'>(
    'approve',
  );
  const [reviewNotes, setReviewNotes] = useState('');

  // New Report Form
  const [reportDate, setReportDate] = useState(
    new Date().toISOString().split('T')[0]!,
  );
  const [workAreaOrShift, setWorkAreaOrShift] = useState('general');
  const [projectStructureId, setProjectStructureId] = useState<string | null>(null);
  const [projectFloorId, setProjectFloorId] = useState<string | null>(null);
  const [reportAttemptKey, setReportAttemptKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [weatherCondition, setWeatherCondition] = useState('clear');
  const [workSummary, setWorkSummary] = useState('');
  const [obstacles, setObstacles] = useState('');
  const [correctiveActions, setCorrectiveActions] = useState('');
  const [manpowerCount, setManpowerCount] = useState('4');
  const [skilLabor, setSkilLabor] = useState('2');
  const [unskilledLabor, setUnskilledLabor] = useState('2');
  const [equipmentList, setEquipmentList] = useState('');

  // Selected tasks progress & site material consumption inside report
  const [selectedTaskId, setSelectedTaskId] = useState<string>('none');
  const [taskWorkDone, setTaskWorkDone] = useState('');
  const [taskProgressPct, setTaskProgressPct] = useState('50');
  const [consumedQtys, setConsumedQtys] = useState<Record<string, string>>({});
  const [photoQueue, setPhotoQueue] = useState<PhotoQueueItem[]>([]);
  const compressionQueueRef = useRef(createSequentialCompressionQueue());
  const activeUploadCountRef = useRef(0);
  const pendingUploadIdsRef = useRef<string[]>([]);
  const retryAttemptsRef = useRef<Record<string, number>>({});
  const photoQueueRef = useRef<PhotoQueueItem[]>([]);
  photoQueueRef.current = photoQueue;

  const draftStorageKey = buildDprDraftStorageKey(userId, projectId, reportDate);

  // Restore saved local draft when projectId / userId / reportDate changes
  useEffect(() => {
    const saved = loadDprDraft(draftStorageKey);
    if (!saved) return;
    setWorkAreaOrShift(saved.workAreaOrShift || 'general');
    setWeatherCondition(saved.weatherCondition || 'clear');
    setWorkSummary(saved.workSummary || '');
    setObstacles(saved.obstacles || '');
    setCorrectiveActions(saved.correctiveActions || '');
    setManpowerCount(saved.manpowerCount || '4');
    setSkilLabor(saved.skilLabor || '2');
    setUnskilledLabor(saved.unskilledLabor || '2');
    setEquipmentList(saved.equipmentList || '');
    setSelectedTaskId(saved.selectedTaskId || 'none');
    setTaskWorkDone(saved.taskWorkDone || '');
    setTaskProgressPct(saved.taskProgressPct || '50');
    setConsumedQtys(saved.consumedQtys || {});
    setPhotoQueue(
      (saved.uploadedPhotos || []).map((p) => ({
        localId: p.fileId,
        name: p.caption || 'site-photo',
        caption: p.caption || '',
        originalBytes: 0,
        finalBytes: 0,
        idempotencyKey: p.fileId,
        status: 'uploaded' as const,
        uploadedFile: { id: p.fileId, downloadUrl: p.url },
      })),
    );
  }, [draftStorageKey]);

  const uploadedPhotos = photoQueue
    .filter((p) => p.status === 'uploaded' && p.uploadedFile)
    .map((p) => ({
      fileId: p.uploadedFile!.id,
      url: p.uploadedFile!.downloadUrl,
      caption: p.caption || p.name,
    }));

  // Persist draft and notify parent dirty-tab guard
  const hasDraftContent =
    workSummary.trim().length > 0 ||
    obstacles.trim().length > 0 ||
    correctiveActions.trim().length > 0 ||
    equipmentList.trim().length > 0 ||
    Object.values(consumedQtys).some((v) => Number(v) > 0) ||
    photoQueue.length > 0;

  useEffect(() => {
    onDirtyChange?.(newReportDialogOpen && hasDraftContent);
    if (!hasDraftContent) return;
    saveDprDraft(draftStorageKey, {
      workAreaOrShift,
      weatherCondition,
      workSummary,
      obstacles,
      correctiveActions,
      manpowerCount,
      skilLabor,
      unskilledLabor,
      equipmentList,
      selectedTaskId,
      taskWorkDone,
      taskProgressPct,
      consumedQtys,
      uploadedPhotos,
    });
  }, [
    newReportDialogOpen,
    hasDraftContent,
    draftStorageKey,
    workAreaOrShift,
    weatherCondition,
    workSummary,
    obstacles,
    correctiveActions,
    manpowerCount,
    skilLabor,
    unskilledLabor,
    equipmentList,
    selectedTaskId,
    taskWorkDone,
    taskProgressPct,
    consumedQtys,
    photoQueue,
    onDirtyChange,
  ]);

  const pumpUploadQueue = () => {
    while (activeUploadCountRef.current < 2 && pendingUploadIdsRef.current.length > 0) {
      const nextId = pendingUploadIdsRef.current.shift()!;
      const item = photoQueueRef.current.find((p) => p.localId === nextId);
      if (!item || !item.file || item.status === 'uploaded') continue;

      activeUploadCountRef.current += 1;
      setPhotoQueue((prev) =>
        prev.map((p) =>
          p.localId === nextId ? { ...p, status: 'uploading', errorMessage: undefined } : p,
        ),
      );

      void uploadProjectPrivateFile(projectId, 'general', item.file, {
        idempotencyKey: item.idempotencyKey,
      })
        .then((uploaded) => {
          delete retryAttemptsRef.current[nextId];
          setPhotoQueue((prev) =>
            prev.map((p) =>
              p.localId === nextId
                ? {
                    ...p,
                    status: 'uploaded',
                    uploadedFile: { id: uploaded.id, downloadUrl: uploaded.downloadUrl },
                    errorMessage: undefined,
                  }
                : p,
            ),
          );
        })
        .catch((err) => {
          const attempt = retryAttemptsRef.current[nextId] ?? 0;
          if (attempt < 2) {
            retryAttemptsRef.current[nextId] = attempt + 1;
            const delayMs = 400 * Math.pow(2, attempt);
            window.setTimeout(() => {
              const current = photoQueueRef.current.find((p) => p.localId === nextId);
              if (current?.file && current.status !== 'uploaded') {
                pendingUploadIdsRef.current.push(nextId);
                pumpUploadQueue();
              }
            }, delayMs);
            return;
          }
          const msg = getApiErrorMessage(err, 'Photo upload failed');
          setPhotoQueue((prev) =>
            prev.map((p) =>
              p.localId === nextId
                ? { ...p, status: 'failed', errorMessage: msg }
                : p,
            ),
          );
        })
        .finally(() => {
          activeUploadCountRef.current = Math.max(0, activeUploadCountRef.current - 1);
          pumpUploadQueue();
        });
    }
  };

  const handlePhotoFilesSelected = (files: File[] | FileList | null) => {
    if (!files || files.length === 0) return;
    Array.from(files).forEach((rawFile) => {
      const localId = crypto.randomUUID();
      const idempotencyKey = crypto.randomUUID();
      setPhotoQueue((prev) => [
        ...prev,
        {
          localId,
          name: rawFile.name,
          caption: rawFile.name,
          originalBytes: rawFile.size,
          finalBytes: rawFile.size,
          idempotencyKey,
          status: 'compressing',
        },
      ]);

      void compressionQueueRef.current(async () => {
        const result = await compressSitePhoto(rawFile);
        setPhotoQueue((prev) =>
          prev.map((p) =>
            p.localId === localId
              ? {
                  ...p,
                  file: result.file,
                  finalBytes: result.outputBytes,
                  status: 'uploading',
                }
              : p,
          ),
        );
        pendingUploadIdsRef.current.push(localId);
        pumpUploadQueue();
      });
    });
  };

  const retryPhotoUpload = (localId: string) => {
    const item = photoQueueRef.current.find((p) => p.localId === localId);
    if (!item?.file) return;
    retryAttemptsRef.current[localId] = 0;
    pendingUploadIdsRef.current.push(localId);
    pumpUploadQueue();
  };

  const discardDraft = () => {
    clearDprDraft(draftStorageKey);
    onDirtyChange?.(false);
    setWorkAreaOrShift('general');
    setWeatherCondition('clear');
    setWorkSummary('');
    setObstacles('');
    setCorrectiveActions('');
    setManpowerCount('4');
    setSkilLabor('2');
    setUnskilledLabor('2');
    setEquipmentList('');
    setSelectedTaskId('none');
    setTaskWorkDone('');
    setTaskProgressPct('50');
    setConsumedQtys({});
    setPhotoQueue([]);
    retryAttemptsRef.current = {};
    setReportAttemptKey(crypto.randomUUID());
    toast.success('Local DPR draft discarded');
  };

  const createReportMutation = useMutation({
    mutationFn: (input: Parameters<typeof createDailyReport>[1]) =>
      createDailyReport(projectId, input),
    onSuccess: () => {
      toast.success('Daily progress report submitted successfully');
      clearDprDraft(draftStorageKey);
      onDirtyChange?.(false);
      setNewReportDialogOpen(false);
      setWorkSummary('');
      setObstacles('');
      setCorrectiveActions('');
      setEquipmentList('');
      setConsumedQtys({});
      setPhotoQueue([]);
      setWorkAreaOrShift('general');
      setReportAttemptKey(crypto.randomUUID());
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'daily-reports'],
      });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'tasks'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to submit daily report'));
    },
  });

  const reviewReportMutation = useMutation({
    mutationFn: (input: {
      action: 'approve' | 'return';
      reviewNotes: string;
    }) => reviewDailyReport(projectId, selectedReportId!, input),
    onSuccess: () => {
      toast.success(
        reviewAction === 'approve'
          ? 'Daily progress report approved'
          : 'Daily progress report returned for revision',
      );
      setReviewDialogOpen(false);
      setReviewNotes('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'daily-reports'],
      });
      queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to review daily report'));
    },
  });

  const reports = reportsQuery.data || [];
  const tasks = tasksQuery.data?.tasks || [];
  const siteBalances = (siteBalancesQuery.data || []).filter(
    (b) => Number(b.quantityOnHand) > 0,
  );
  const detail = detailQuery.data;

  const hasActivePhotoUploads = photoQueue.some(
    (p) => p.status === 'compressing' || p.status === 'uploading',
  );
  const hasFailedPhotoUploads = photoQueue.some((p) => p.status === 'failed');
  const isSubmitBlockedByPhotos = hasActivePhotoUploads || hasFailedPhotoUploads;

  const buildReportPayload = () => {
    const taskProgress =
      selectedTaskId !== 'none'
        ? [
            {
              taskId: selectedTaskId,
              workCompletedToday: taskWorkDone.trim() || 'Work continued',
              progressPercentage: Number(taskProgressPct) || 0,
            },
          ]
        : [];
    const manpowerDetails = [
      { trade: 'Skilled Technician', count: Number(skilLabor) || 0 },
      { trade: 'Helper / Unskilled', count: Number(unskilledLabor) || 0 },
    ];
    const equipmentDetails = equipmentList
      ? equipmentList.split(',').map((eq) => ({
          equipmentName: eq.trim(),
          count: 1,
          status: 'operational',
        }))
      : [];
    const materialConsumption = siteBalances
      .map((bal) => {
        const key = `${bal.itemId}::${bal.brandOfferingId ?? ''}`;
        const qty = Number(consumedQtys[key] || 0);
        return qty > 0
          ? {
              itemId: bal.itemId,
              brandOfferingId: bal.brandOfferingId ?? null,
              quantityConsumed: qty,
            }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return {
      reportDate,
      workAreaOrShift: workAreaOrShift.trim() || 'general',
      projectStructureId,
      projectFloorId,
      weatherCondition,
      workSummary: workSummary.trim(),
      obstaclesEncountered: obstacles.trim() || undefined,
      correctiveActions: correctiveActions.trim() || undefined,
      manpowerCount: Number(manpowerCount) || 0,
      manpowerDetails,
      equipmentDetails,
      sitePhotos: uploadedPhotos.length > 0 ? uploadedPhotos : undefined,
      taskProgress,
      materialConsumption:
        materialConsumption.length > 0 ? materialConsumption : undefined,
      idempotencyKey: reportAttemptKey,
    };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            Daily Progress Reports (DPR)
          </h2>
          <p className="text-xs text-muted-foreground">
            Site logs submitted by field engineers covering manpower, equipment,
            and verified site material consumption.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 text-xs"
          onClick={() => setNewReportDialogOpen(true)}
        >
          <Plus className="mr-1.5 size-3.5" />
          Submit Daily Report
        </Button>
      </div>

      {reports.length === 0 ? (
        <div className="rounded-md border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-semibold text-foreground">
            No daily progress reports logged yet
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Site engineers can record daily activities, obstacle notices,
            manpower, and installed quantities.
          </p>
          <Button
            size="sm"
            className="mt-4 h-8 text-xs"
            onClick={() => setNewReportDialogOpen(true)}
          >
            <Plus className="mr-1.5 size-3.5" />
            Submit Daily Report
          </Button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border bg-card">
          <Table>
            <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
              <TableRow>
                <TableHead className="px-3 py-2 text-xs">Date</TableHead>
                <TableHead className="px-3 py-2 text-xs">Report Number</TableHead>
                <TableHead className="px-3 py-2 text-xs">Site Engineer</TableHead>
                <TableHead className="px-3 py-2 text-xs">Revision</TableHead>
                <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                <TableHead className="px-3 py-2 text-xs">Review Notes</TableHead>
                <TableHead className="px-3 py-2 text-right text-xs">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reports.map((report) => {
                const badge = reportStatusBadges[report.status] || {
                  label: report.status,
                  tone: 'neutral' as SemanticTone,
                };
                return (
                  <TableRow
                    key={report.id}
                    className="transition-colors duration-150 hover:bg-muted/40"
                  >
                    <TableCell className="px-3 py-2 font-mono text-xs font-medium tabular-nums">
                      <div className="flex items-center gap-1.5">
                        <CalendarDays className="size-3.5 text-muted-foreground" />
                        <span>{report.reportDate}</span>
                        {report.workAreaOrShift &&
                          report.workAreaOrShift !== 'general' && (
                            <Badge variant="outline" className="rounded-md text-xs">
                              {report.workAreaOrShift}
                            </Badge>
                          )}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2 font-mono text-xs font-semibold text-primary tabular-nums">
                      {report.reportNumber}
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      <div className="flex items-center gap-1.5 text-xs">
                        <User className="size-3.5 text-muted-foreground" />
                        {report.siteEngineerName}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      <Badge
                        variant="outline"
                        className={cn(
                          'rounded-md px-2 py-0.5 font-mono text-xs tabular-nums',
                          SEMANTIC_BADGE_CLASSES.neutral,
                        )}
                      >
                        Rev {report.currentRevisionNumber}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      <Badge
                        variant="outline"
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-medium',
                          SEMANTIC_BADGE_CLASSES[badge.tone],
                        )}
                      >
                        {badge.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate px-3 py-2 text-xs text-muted-foreground">
                      {report.reviewNotes || '—'}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs"
                        onClick={() => setSelectedReportId(report.id)}
                      >
                        <Eye className="mr-1 size-3.5" />
                        Inspect
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Sheet: View Report Details & Review */}
      <Sheet
        open={Boolean(selectedReportId)}
        onOpenChange={(open) => !open && setSelectedReportId(null)}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          {detail && (
            <>
              <SheetHeader className="shrink-0 border-b bg-card px-6 py-4 pr-12">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                    {detail.report.reportNumber}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-md px-2 py-0.5 text-xs font-medium',
                      SEMANTIC_BADGE_CLASSES[
                        reportStatusBadges[detail.report.status]?.tone ??
                          'neutral'
                      ],
                    )}
                  >
                    {reportStatusBadges[detail.report.status]?.label ||
                      detail.report.status}
                  </Badge>
                </div>
                <SheetTitle className="font-mono text-base font-semibold tabular-nums">
                  Daily Report — {detail.report.reportDate}
                </SheetTitle>
                <SheetDescription className="text-xs">
                  Submitted by {detail.report.siteEngineerName} · Revision{' '}
                  <span className="font-mono">
                    {detail.report.currentRevisionNumber}
                  </span>
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
                {detail.report.reviewNotes && (
                  <div className="rounded-md border bg-muted/30 p-3 text-xs">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Manager Review Feedback
                    </p>
                    <p className="mt-1 text-foreground">
                      {detail.report.reviewNotes}
                    </p>
                  </div>
                )}

                {detail.latestRevision && (
                  <div className="space-y-4">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Work Summary
                      </h4>
                      <p className="mt-1 text-sm text-foreground">
                        {detail.latestRevision.workSummary}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div className="rounded-md border p-2.5">
                        <span className="text-muted-foreground">Weather</span>
                        <p className="mt-0.5 font-medium capitalize">
                          {detail.latestRevision.weatherCondition.replaceAll(
                            '_',
                            ' ',
                          )}
                        </p>
                      </div>
                      <div className="rounded-md border p-2.5">
                        <span className="text-muted-foreground">
                          Site Manpower
                        </span>
                        <p className="mt-0.5 font-mono font-medium tabular-nums">
                          {detail.latestRevision.manpowerCount} personnel
                        </p>
                      </div>
                    </div>

                    {detail.latestRevision.obstaclesEncountered && (
                      <div className="rounded-md border border-rose-500/20 bg-rose-500/5 p-3 text-xs">
                        <h4 className="flex items-center gap-1.5 font-semibold text-rose-600 dark:text-rose-400">
                          <AlertCircle className="size-4" />
                          Obstacles / Delays
                        </h4>
                        <p className="mt-1 text-muted-foreground">
                          {detail.latestRevision.obstaclesEncountered}
                        </p>
                        {detail.latestRevision.correctiveActions && (
                          <p className="mt-1.5 text-foreground">
                            <strong>Action Plan:</strong>{' '}
                            {detail.latestRevision.correctiveActions}
                          </p>
                        )}
                      </div>
                    )}

                    {detail.taskProgress.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Tasks Completed Today
                        </h4>
                        <div className="space-y-1.5">
                          {detail.taskProgress.map((tp) => (
                            <div
                              key={tp.taskId}
                              className="flex items-center justify-between rounded-md border p-2.5 text-xs"
                            >
                              <div>
                                <p className="font-medium">{tp.taskTitle}</p>
                                <p className="text-muted-foreground">
                                  {tp.workCompletedToday}
                                </p>
                              </div>
                              <Badge
                                variant="outline"
                                className={cn(
                                  'rounded-md font-mono text-xs tabular-nums',
                                  SEMANTIC_BADGE_CLASSES.progress,
                                )}
                              >
                                {tp.progressPercentage}%
                              </Badge>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {detail.materialConsumption.length > 0 && (
                      <div className="space-y-2">
                        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Material Consumed on Site
                        </h4>
                        <div className="space-y-1.5">
                          {detail.materialConsumption.map((m) => (
                            <div
                              key={
                                m.id ||
                                `${m.itemId}-${m.brandOfferingId ?? ''}`
                              }
                              className="flex items-center justify-between gap-2 rounded-md border p-2.5 text-xs"
                            >
                              <div>
                                <p className="font-medium">{m.itemName}</p>
                                <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                                  <span className="font-mono">{m.itemCode}</span>
                                  {m.isReversed && (
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        'rounded-md px-1.5 py-0 text-xs',
                                        SEMANTIC_BADGE_CLASSES.danger,
                                      )}
                                    >
                                      Reversed
                                    </Badge>
                                  )}
                                  {!m.isReversed && m.stockLedgerEntryId && (
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        'rounded-md px-1.5 py-0 text-xs',
                                        SEMANTIC_BADGE_CLASSES.success,
                                      )}
                                    >
                                      Site Stock Deducted
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              <span className="font-mono font-semibold tabular-nums">
                                {m.quantityConsumed} units
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {detail.report.status === 'submitted' && (
                <SheetFooter className="shrink-0 flex-row gap-2 border-t bg-card px-6 py-3">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 flex-1 text-xs text-destructive hover:bg-destructive/10"
                    onClick={() => {
                      setReviewAction('return');
                      setReviewDialogOpen(true);
                    }}
                  >
                    <RefreshCw className="mr-1.5 size-3.5" />
                    Return for Revision
                  </Button>
                  <Button
                    size="sm"
                    className="h-9 flex-1 text-xs"
                    onClick={() => {
                      setReviewAction('approve');
                      setReviewDialogOpen(true);
                    }}
                  >
                    <CheckCircle2 className="mr-1.5 size-3.5" />
                    Approve Report
                  </Button>
                </SheetFooter>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Sheet: Create Daily Report */}
      <Sheet open={newReportDialogOpen} onOpenChange={setNewReportDialogOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Submit Daily Progress Report
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record manpower, tasks completed, site stock consumed, and site
              conditions for the day.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="dpr-date" className="text-xs font-semibold">
                  Report Date *
                </Label>
                <Input
                  id="dpr-date"
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dpr-area" className="text-xs font-semibold">
                  Work Area / Shift
                </Label>
                <Input
                  id="dpr-area"
                  className="h-9 text-xs"
                  placeholder="general"
                  value={workAreaOrShift}
                  onChange={(e) => setWorkAreaOrShift(e.target.value)}
                />
              </div>
              <div className="sm:col-span-3">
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
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Weather</Label>
                <Select
                  value={weatherCondition}
                  onValueChange={setWeatherCondition}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="clear" className="text-xs">
                      Clear / Fair
                    </SelectItem>
                    <SelectItem value="sunny" className="text-xs">
                      Sunny
                    </SelectItem>
                    <SelectItem value="cloudy" className="text-xs">
                      Cloudy
                    </SelectItem>
                    <SelectItem value="rainy" className="text-xs">
                      Rainy
                    </SelectItem>
                    <SelectItem value="dust_storm" className="text-xs">
                      Dust Storm
                    </SelectItem>
                    <SelectItem value="extreme_heat" className="text-xs">
                      Extreme Heat
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="dpr-work" className="text-xs font-semibold">
                Work Summary *
              </Label>
              <Textarea
                id="dpr-work"
                rows={3}
                className="text-sm"
                placeholder="Summary of piping, cabling, or equipment installation performed today..."
                value={workSummary}
                onChange={(e) => setWorkSummary(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="dpr-mp" className="text-xs font-semibold">
                  Total Manpower
                </Label>
                <Input
                  id="dpr-mp"
                  type="number"
                  min="0"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={manpowerCount}
                  onChange={(e) => setManpowerCount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dpr-skilled" className="text-xs font-semibold">
                  Skilled
                </Label>
                <Input
                  id="dpr-skilled"
                  type="number"
                  min="0"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={skilLabor}
                  onChange={(e) => setSkilLabor(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label
                  htmlFor="dpr-unskilled"
                  className="text-xs font-semibold"
                >
                  Helpers
                </Label>
                <Input
                  id="dpr-unskilled"
                  type="number"
                  min="0"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={unskilledLabor}
                  onChange={(e) => setUnskilledLabor(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="dpr-equip" className="text-xs font-semibold">
                Equipment & Machinery on Site
              </Label>
              <Input
                id="dpr-equip"
                className="h-9 text-sm"
                placeholder="e.g. Scaffolding 3 sets, Pipe groover 1 no, Welding set"
                value={equipmentList}
                onChange={(e) => setEquipmentList(e.target.value)}
              />
            </div>

            {/* Task Progress Link (exclude system_hook tasks driven automatically by POD/NOC/Handover) */}
            {tasks.some((t) => t.progressSource !== 'system_hook') && (
              <div className="space-y-2.5 rounded-md border bg-muted/20 p-3">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Task Progress Update (Optional)
                </Label>
                <div className="space-y-2">
                  <SearchableSelect
                    value={selectedTaskId}
                    onValueChange={setSelectedTaskId}
                    placeholder="Select task to advance"
                    searchPlaceholder="Search task number or title..."
                    options={[
                      { value: 'none', label: 'None' },
                      ...tasks
                        .filter((t) => t.progressSource !== 'system_hook')
                        .map((t) => ({
                          value: t.id,
                          label: `${t.taskNumber} - ${t.title}`,
                          meta: t.milestoneCode ?? undefined,
                        })),
                    ]}
                    triggerClassName="h-9 text-xs"
                  />
                  {tasks.some((t) => t.progressSource === 'system_hook') && (
                    <p className="text-xs text-muted-foreground">
                      System-driven tasks (POD deliveries, site returns, Fire NOC, handover) update automatically and are excluded from manual DPR progress.
                    </p>
                  )}

                  {selectedTaskId !== 'none' && (
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold">
                          Work Performed
                        </Label>
                        <Input
                          className="h-8 text-xs"
                          placeholder="e.g. Completed 12 joints"
                          value={taskWorkDone}
                          onChange={(e) => setTaskWorkDone(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold">
                          New Progress %
                        </Label>
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          className="h-8 font-mono text-xs tabular-nums"
                          value={taskProgressPct}
                          onChange={(e) => setTaskProgressPct(e.target.value)}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {siteBalances.length > 0 && (
              <div className="space-y-2.5 rounded-md border bg-muted/20 p-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Site Stock Material Consumption (Deducted on Approval)
                  </h4>
                  <span className="text-xs text-muted-foreground">
                    Live Verified Site Stock
                  </span>
                </div>
                <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
                  {siteBalances.map((bal) => {
                    const key = `${bal.itemId}::${bal.brandOfferingId ?? ''}`;
                    return (
                      <div
                        key={bal.id}
                        className="flex items-center justify-between gap-3 rounded-md border bg-background p-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{bal.itemName}</p>
                          <p className="text-muted-foreground tabular-nums">
                            <span className="font-mono">{bal.itemCode}</span>
                            {bal.brandName ? ` · ${bal.brandName}` : ''} ·
                            Available:{' '}
                            <span className="font-mono font-semibold text-foreground">
                              {Number(bal.quantityOnHand)}
                            </span>
                          </p>
                        </div>
                        <Input
                          type="number"
                          min="0"
                          max={Number(bal.quantityOnHand)}
                          step="0.01"
                          placeholder="0"
                          className="h-8 w-24 text-right font-mono text-xs tabular-nums"
                          value={consumedQtys[key] ?? ''}
                          onChange={(e) =>
                            setConsumedQtys((prev) => ({
                              ...prev,
                              [key]: e.target.value,
                            }))
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="dpr-obstacles" className="text-xs font-semibold">
                Obstacles / Stoppages (Optional)
              </Label>
              <Textarea
                id="dpr-obstacles"
                rows={2}
                className="text-sm"
                placeholder="Any client clearance issues, site access blocks, or material shortages..."
                value={obstacles}
                onChange={(e) => setObstacles(e.target.value)}
              />
            </div>

            <div className="space-y-2 rounded-md border bg-muted/20 p-3">
              <div>
                <Label htmlFor="dpr-photos" className="text-xs font-semibold">
                  Site Progress Photos (Optional)
                </Label>
                <p className="text-xs text-muted-foreground">
                  Images &ge; 1 MiB are compressed cleanly on-device; max 2 parallel uploads with automatic retry.
                </p>
              </div>
              <UploadDropzone
                accept="image/*"
                capture="environment"
                multiple
                hint="Drop or capture site progress photos (up to 2 uploaded in parallel)"
                onFilesSelected={handlePhotoFilesSelected}
              />
              {photoQueue.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {photoQueue.map((item) => (
                    <div
                      key={item.localId}
                      className="flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <p className="truncate font-medium">{item.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {item.status === 'compressing'
                              ? 'Compressing on device…'
                              : item.status === 'uploading'
                                ? 'Uploading…'
                                : item.status === 'uploaded'
                                  ? `Uploaded${item.originalBytes > item.finalBytes && item.originalBytes > 0 ? ` (${Math.round(item.originalBytes / 1024)} KB → ${Math.round(item.finalBytes / 1024)} KB)` : ''}`
                                  : item.errorMessage || 'Upload failed'}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.status === 'failed' && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => retryPhotoUpload(item.localId)}
                          >
                            <RotateCw className="mr-1 size-3" />
                            Retry
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            setPhotoQueue((prev) =>
                              prev.filter((p) => p.localId !== item.localId),
                            )
                          }
                        >
                          <Trash2 className="size-3 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {isSubmitBlockedByPhotos && (
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  {hasFailedPhotoUploads
                    ? 'Retry or remove failed photo uploads before submitting.'
                    : 'Wait for photo compression and uploads to finish before submitting.'}
                </p>
              )}
            </div>
          </div>
          {createReportMutation.isError && (
            <div className="px-6 pb-3">
              <MutationRetryAlert
                error={createReportMutation.error}
                isPending={createReportMutation.isPending}
                onRetry={() => createReportMutation.mutate(buildReportPayload())}
              />
            </div>
          )}
          <SheetFooter className="shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-6 py-3">
            <div>
              {hasDraftContent && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-9 text-xs text-muted-foreground hover:text-destructive"
                  disabled={createReportMutation.isPending}
                  onClick={discardDraft}
                >
                  Discard Draft
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setNewReportDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                disabled={!workSummary.trim() || createReportMutation.isPending || isSubmitBlockedByPhotos}
                onClick={() => createReportMutation.mutate(buildReportPayload())}
              >
                {createReportMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {createReportMutation.isPending ? 'Submitting...' : 'Submit DPR'}
              </Button>
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Dialog: Review Report */}
      <Dialog open={reviewDialogOpen} onOpenChange={setReviewDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              {reviewAction === 'approve'
                ? 'Approve Daily Progress Report'
                : 'Return Daily Progress Report'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {reviewAction === 'approve'
                ? 'Verify and accept site reported progress into project records.'
                : 'Return report to site engineer for corrections or missing evidence.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="review-notes" className="text-xs font-semibold">
                Review Comments *
              </Label>
              <Textarea
                id="review-notes"
                rows={3}
                className="text-sm"
                placeholder={
                  reviewAction === 'approve'
                    ? 'Verified against site visit notes...'
                    : 'Please detail reason for returning and required corrections...'
                }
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
              disabled={!reviewNotes.trim() || reviewReportMutation.isPending}
              onClick={() =>
                reviewReportMutation.mutate({
                  action: reviewAction,
                  reviewNotes: reviewNotes.trim(),
                })
              }
            >
              {reviewReportMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {reviewReportMutation.isPending
                ? 'Processing...'
                : reviewAction === 'approve'
                  ? 'Confirm Approval'
                  : 'Return Report'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
