import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  CalendarClock,
  Camera,
  CheckCircle2,
  Clock,
  Lock,
  LogIn,
  LogOut,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import { amcVisitsQuery } from '@/api/amc';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  ATTENDANCE_STATUS_META,
  createAttendanceRegularization,
  formatMinutesHm,
  hrAttendanceMeMonthlyQuery,
  hrAttendanceMeTodayQuery,
  hrAttendancePunchPhotoUrl,
  submitFieldPunchJson,
  type HrAttendanceDirection,
} from '@/api/hrAttendance';
import { projectsQuery } from '@/api/projects';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { UploadedFilePreviewDialog } from '@/components/ImagePreview';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { UploadDropzone } from '@/components/UploadDropzone';
import { useCompanyProfile } from '@/hooks/useCompanyProfile';
import { useFileUpload } from '@/hooks/useFileUpload';

function getCurrentIstYearMonth(): { year: number; month: number } {
  const istNow = new Date(Date.now() + 330 * 60_000);
  return { year: istNow.getUTCFullYear(), month: istNow.getUTCMonth() + 1 };
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `punch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatIstTime(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

async function captureForegroundPosition(): Promise<{
  latitude?: number;
  longitude?: number;
  locationAccuracyMeters?: number;
  gpsWarning?: string;
}> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { gpsWarning: 'Browser geolocation is unavailable; punching without GPS.' };
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          locationAccuracyMeters: Math.round(pos.coords.accuracy),
        });
      },
      () => {
        resolve({ gpsWarning: 'Location permission declined/unavailable; punching without GPS.' });
      },
      { enableHighAccuracy: true, timeout: 5_000, maximumAge: 0 },
    );
  });
}

const regModalSchema = z
  .object({
    attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    requestType: z.enum(['missed_punch', 'on_duty', 'status_correction']),
    inTimeHHMM: z.string().optional(),
    outTimeHHMM: z.string().optional(),
    requestedStatus: z.enum(['present', 'half_day', 'on_duty']).optional(),
    reason: z.string().trim().min(5, 'Reason must be at least 5 characters.'),
  })
  .superRefine((vals, ctx) => {
    if (vals.requestType === 'missed_punch') {
      if (!vals.inTimeHHMM || !vals.outTimeHHMM) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['inTimeHHMM'],
          message: 'Enter both Check-In and Check-Out times (IST).',
        });
      }
    } else if (!vals.requestedStatus) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requestedStatus'],
        message: 'Select the requested attendance status.',
      });
    }
  });

type RegModalFormValues = z.infer<typeof regModalSchema>;

export function MyAttendancePage() {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const { isModuleEnabled } = useCompanyProfile(user?.id ?? null);
  const perms = user?.permissions ?? [];
  const canSelfRead =
    perms.includes('system.access.all') || perms.includes('hr.attendance.self.read');
  const canSelfPunch =
    perms.includes('system.access.all') || perms.includes('hr.attendance.self.punch');
  const canSelfRegularize =
    perms.includes('system.access.all') || perms.includes('hr.attendance.self.regularize');
  const canReadProjects =
    isModuleEnabled('projects') &&
    (perms.includes('system.access.all') || perms.includes('project.read'));
  const canReadAmcVisits =
    isModuleEnabled('amc') &&
    (perms.includes('system.access.all') || perms.includes('amc.visit.read'));

  const istYm = getCurrentIstYearMonth();
  const [year, setYear] = useState(istYm.year);
  const [month, setMonth] = useState(istYm.month);

  const todayQuery = useQuery({
    ...hrAttendanceMeTodayQuery(),
    enabled: canSelfRead,
  });
  const monthlyQuery = useQuery({
    ...hrAttendanceMeMonthlyQuery(year, month),
    enabled: canSelfRead,
  });

  const projectsListQuery = useQuery({
    ...projectsQuery({ page: 1, pageSize: 50, sort: 'projectNumber', direction: 'asc' }),
    enabled: canReadProjects,
  });
  const amcVisitsListQuery = useQuery({
    ...amcVisitsQuery({ page: 1, limit: 50 }),
    enabled: canReadAmcVisits,
  });

  const [contextKind, setContextKind] = useState<'none' | 'project' | 'amc'>('none');
  const [projectId, setProjectId] = useState('');
  const [amcVisitId, setAmcVisitId] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [previewPunchId, setPreviewPunchId] = useState<string | null>(null);
  const [punchPending, setPunchPending] = useState(false);

  const photoUpload = useFileUpload({ policyKey: 'hr_attendance_photo' });

  const [regModalOpen, setRegModalOpen] = useState(false);
  const regForm = useForm<RegModalFormValues>({
    resolver: zodResolver(regModalSchema),
    defaultValues: {
      attendanceDate: '',
      requestType: 'missed_punch',
      inTimeHHMM: '09:30',
      outTimeHHMM: '18:30',
      requestedStatus: 'on_duty',
      reason: '',
    },
  });

  const regMutation = useMutation({
    mutationFn: async (vals: RegModalFormValues) => {
      const requestedInAt =
        vals.requestType === 'missed_punch' && vals.inTimeHHMM
          ? `${vals.attendanceDate}T${vals.inTimeHHMM}:00+05:30`
          : undefined;
      const requestedOutAt =
        vals.requestType === 'missed_punch' && vals.outTimeHHMM
          ? `${vals.attendanceDate}T${vals.outTimeHHMM}:00+05:30`
          : undefined;
      return createAttendanceRegularization({
        attendanceDate: vals.attendanceDate,
        requestType: vals.requestType,
        requestedInAt,
        requestedOutAt,
        requestedStatus: vals.requestType !== 'missed_punch' ? vals.requestedStatus : undefined,
        reason: vals.reason,
      });
    },
    onSuccess: (created) => {
      toast.success(`Submitted regularization ${created.requestNumber}.`);
      setRegModalOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const handleFieldPunch = async (direction: HrAttendanceDirection) => {
    if (punchPending || photoUpload.uploading) return;
    setPunchPending(true);
    const idempotencyKey = makeIdempotencyKey();

    try {
      const gps = await captureForegroundPosition();
      if (gps.gpsWarning) {
        toast.info(gps.gpsWarning);
      }
      const chosenProjectId = contextKind === 'project' && projectId ? projectId : undefined;
      const chosenVisitId = contextKind === 'amc' && amcVisitId ? amcVisitId : undefined;

      if (selectedFiles.length > 0) {
        const qp = new URLSearchParams();
        if (chosenProjectId) qp.set('projectId', chosenProjectId);
        if (chosenVisitId) qp.set('amcVisitId', chosenVisitId);
        const querySuffix = qp.toString() ? `?${qp.toString()}` : '';

        const extraFields: Record<string, string> = {
          direction,
        };
        if (chosenProjectId) extraFields.projectId = chosenProjectId;
        if (chosenVisitId) extraFields.amcVisitId = chosenVisitId;
        if (gps.latitude !== undefined) extraFields.latitude = String(gps.latitude);
        if (gps.longitude !== undefined) extraFields.longitude = String(gps.longitude);
        if (gps.locationAccuracyMeters !== undefined) {
          extraFields.locationAccuracyMeters = String(gps.locationAccuracyMeters);
        }
        if (notes.trim()) extraFields.notes = notes.trim();

        await photoUpload.upload({
          url: `/hr/attendance/field-punch${querySuffix}`,
          files: selectedFiles,
          fieldName: 'file',
          extraFields,
          headers: { 'Idempotency-Key': idempotencyKey },
        });
      } else {
        await submitFieldPunchJson(
          {
            direction,
            projectId: chosenProjectId,
            amcVisitId: chosenVisitId,
            latitude: gps.latitude,
            longitude: gps.longitude,
            locationAccuracyMeters: gps.locationAccuracyMeters,
            notes: notes.trim() || undefined,
          },
          idempotencyKey,
        );
      }

      toast.success(direction === 'in' ? 'Checked in successfully.' : 'Checked out successfully.');
      setSelectedFiles([]);
      setNotes('');
      await queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setPunchPending(false);
    }
  };

  const today = todayQuery.data;
  const linked = today?.linkedEmployee ?? null;
  const isMonthLocked = today?.monthLock?.status === 'locked';
  const isExited = linked?.employmentStatus === 'exited';
  const punchBlocked = !canSelfPunch || !linked || isExited || isMonthLocked;

  const openRegularizeModal = (dateStr: string, status: string | null) => {
    regForm.reset({
      attendanceDate: dateStr,
      requestType: status === 'missed_punch' ? 'missed_punch' : 'status_correction',
      inTimeHHMM: '09:30',
      outTimeHHMM: '18:30',
      requestedStatus: 'present',
      reason: '',
    });
    setRegModalOpen(true);
  };

  const monthly = monthlyQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <CalendarClock className="size-6 text-primary" />
            My Attendance
          </h1>
          <p className="text-sm text-muted-foreground">
            Foreground field check-in / check-out, daily shift summary, and monthly attendance log (IST).
          </p>
        </div>
        {linked && (
          <Badge variant="outline" className="font-mono">
            {linked.employeeCode} · {linked.fullName}
          </Badge>
        )}
      </div>

      {todayQuery.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : !linked ? (
        <Alert>
          <ShieldCheck className="size-4" />
          <AlertTitle>HR Employee Profile Not Linked</AlertTitle>
          <AlertDescription>
            Your login account is not yet linked to an HR employee record. Contact HR to link your profile before recording attendance punches.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {isExited && (
            <Alert variant="destructive">
              <AlertTitle>Employee Status: Exited</AlertTitle>
              <AlertDescription>
                Attendance check-ins are disabled for exited employees.
              </AlertDescription>
            </Alert>
          )}
          {isMonthLocked && (
            <Alert>
              <Lock className="size-4" />
              <AlertTitle>Current Attendance Month Locked</AlertTitle>
              <AlertDescription>
                Attendance for {today?.monthLock?.year}-{String(today?.monthLock?.month ?? '').padStart(2, '0')} is locked by HR/Management.
              </AlertDescription>
            </Alert>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Field Check-In / Check-Out Card */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2 text-base">
                  <span>Field Check-In / Check-Out</span>
                  {today?.shift && (
                    <Badge variant="secondary" className="font-mono text-xs">
                      {today.shift.code} ({today.shift.startTime}–{today.shift.endTime})
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription>
                  Server timestamps every punch in IST. Optional photo preserves EXIF metadata.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Alert>
                  <MapPin className="size-4" />
                  <AlertTitle>Foreground Location Privacy</AlertTitle>
                  <AlertDescription className="text-xs">
                    Location is captured only when you tap Check In / Check Out — never in the background.
                  </AlertDescription>
                </Alert>

                {(canReadProjects || canReadAmcVisits) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="fp-context-kind">Site Context (Optional)</Label>
                      <Select
                        value={contextKind}
                        onValueChange={(v) => {
                          setContextKind(v as 'none' | 'project' | 'amc');
                          setProjectId('');
                          setAmcVisitId('');
                        }}
                      >
                        <SelectTrigger id="fp-context-kind">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">General / Office</SelectItem>
                          {canReadProjects && <SelectItem value="project">Assigned Project</SelectItem>}
                          {canReadAmcVisits && <SelectItem value="amc">Assigned AMC Visit</SelectItem>}
                        </SelectContent>
                      </Select>
                    </div>

                    {contextKind === 'project' && (
                      <div className="space-y-1">
                        <Label htmlFor="fp-project">Project</Label>
                        <Select value={projectId} onValueChange={setProjectId}>
                          <SelectTrigger id="fp-project">
                            <SelectValue placeholder="Choose project..." />
                          </SelectTrigger>
                          <SelectContent>
                            {(projectsListQuery.data?.items ?? []).map((p) => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.projectNumber} · {p.title}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {contextKind === 'amc' && (
                      <div className="space-y-1">
                        <Label htmlFor="fp-amc-visit">AMC Visit</Label>
                        <Select value={amcVisitId} onValueChange={setAmcVisitId}>
                          <SelectTrigger id="fp-amc-visit">
                            <SelectValue placeholder="Choose visit..." />
                          </SelectTrigger>
                          <SelectContent>
                            {(amcVisitsListQuery.data?.items ?? []).map((v) => (
                              <SelectItem key={v.id} value={v.id}>
                                {v.visitNumber} ({v.scheduledDate})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1">
                  <Label htmlFor="fp-notes">Remarks (Optional)</Label>
                  <Input
                    id="fp-notes"
                    placeholder="Site arrival / departure remark"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    maxLength={500}
                  />
                </div>

                <UploadDropzone
                  id="hr-field-punch-photo"
                  policyKey="hr_attendance_photo"
                  label="Attach optional selfie / site check-in photo"
                  hint="JPEG, PNG, or WebP up to 10 MiB"
                  files={selectedFiles}
                  onFilesChange={setSelectedFiles}
                  uploading={photoUpload.uploading}
                  progress={photoUpload.progress}
                  serverError={photoUpload.error}
                  onAbort={photoUpload.abort}
                  compact
                />

                <div className="flex flex-wrap gap-3 pt-1">
                  <Button
                    type="button"
                    disabled={punchBlocked || punchPending || photoUpload.uploading}
                    onClick={() => void handleFieldPunch('in')}
                  >
                    <LogIn className="mr-1.5 size-4" />
                    {punchPending ? 'Submitting...' : 'Check In'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={punchBlocked || punchPending || photoUpload.uploading}
                    onClick={() => void handleFieldPunch('out')}
                  >
                    <LogOut className="mr-1.5 size-4" />
                    Check Out
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Today's Punches & Live Status */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2 text-base">
                  <span>Today ({today?.todayIst})</span>
                  {today?.dailyAttendance && (
                    <Badge
                      variant="outline"
                      className={ATTENDANCE_STATUS_META[today.dailyAttendance.status].badgeClass}
                    >
                      {ATTENDANCE_STATUS_META[today.dailyAttendance.status].label}
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription>
                  Live status automatically marks today as In Progress until shift completion.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {today?.dailyAttendance && (
                  <div className="grid grid-cols-3 gap-3 rounded-lg border bg-muted/20 p-3 text-xs">
                    <div>
                      <p className="text-muted-foreground">First In</p>
                      <p className="font-mono font-semibold text-sm">
                        {formatIstTime(today.dailyAttendance.firstInAt)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Last Out</p>
                      <p className="font-mono font-semibold text-sm">
                        {formatIstTime(today.dailyAttendance.lastOutAt)}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Worked</p>
                      <p className="font-mono font-semibold text-sm">
                        {formatMinutesHm(today.dailyAttendance.workedMinutes)}
                      </p>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    Recorded Punches Today ({today?.punches.length ?? 0})
                  </p>
                  {(today?.punches.length ?? 0) === 0 ? (
                    <p className="text-xs text-muted-foreground rounded-md border p-3">
                      No punches logged yet today.
                    </p>
                  ) : (
                    (today?.punches ?? []).map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Clock className="size-3.5 text-muted-foreground" />
                          <span className="font-mono font-semibold">{formatIstTime(p.punchedAt)}</span>
                          <Badge variant="outline" className="uppercase text-[10px]">
                            {p.direction}
                          </Badge>
                          {p.isDebounced && (
                            <Badge variant="destructive" className="text-[10px]">
                              Debounced
                            </Badge>
                          )}
                          {p.latitude !== null && p.longitude !== null && (
                            <span className="font-mono text-muted-foreground">
                              {p.latitude.toFixed(4)}, {p.longitude.toFixed(4)}
                            </span>
                          )}
                        </div>
                        {p.hasPhoto && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setPreviewPunchId(p.id)}
                          >
                            <Camera className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Personal Monthly Summary & Table */}
          <Card>
            <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Personal Monthly Attendance</CardTitle>
                <CardDescription>
                  Click Request Regularization on past missed punches or absent days before month lock.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  value={String(month)}
                  onValueChange={(v) => setMonth(Number(v))}
                >
                  <SelectTrigger className="w-32" aria-label="Month">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <SelectItem key={m} value={String(m)}>
                        {new Date(2026, m - 1, 1).toLocaleString('en-US', { month: 'long' })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
                  <SelectTrigger className="w-24" aria-label="Year">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[istYm.year - 1, istYm.year, istYm.year + 1].map((y) => (
                      <SelectItem key={y} value={String(y)}>
                        {y}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {monthly && (
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                  <div className="rounded-md border p-2.5">
                    <p className="text-muted-foreground">Present</p>
                    <p className="font-mono text-lg font-semibold">{monthly.summary.presentDays}</p>
                  </div>
                  <div className="rounded-md border p-2.5">
                    <p className="text-muted-foreground">Half Day</p>
                    <p className="font-mono text-lg font-semibold">{monthly.summary.halfDays}</p>
                  </div>
                  <div className="rounded-md border p-2.5">
                    <p className="text-muted-foreground">Absent / MP</p>
                    <p className="font-mono text-lg font-semibold">
                      {monthly.summary.absentDays + monthly.summary.missedPunchDays}
                    </p>
                  </div>
                  <div className="rounded-md border p-2.5">
                    <p className="text-muted-foreground">Leave / OD</p>
                    <p className="font-mono text-lg font-semibold">
                      {monthly.summary.onLeaveDays + monthly.summary.onDutyDays}
                    </p>
                  </div>
                  <div className="rounded-md border p-2.5">
                    <p className="text-muted-foreground">Late Marks</p>
                    <p className="font-mono text-lg font-semibold">
                      {monthly.summary.lateCount}
                      {monthly.summary.lateMarkPenaltyDays > 0
                        ? ` (-${monthly.summary.lateMarkPenaltyDays}d)`
                        : ''}
                    </p>
                  </div>
                  <div className="rounded-md border p-2.5">
                    <p className="text-muted-foreground">Worked Hours</p>
                    <p className="font-mono text-lg font-semibold">
                      {formatMinutesHm(monthly.summary.totalWorkedMinutes)}
                    </p>
                  </div>
                </div>
              )}

              {monthlyQuery.isLoading ? (
                <Skeleton className="h-48 w-full" />
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>First In</TableHead>
                        <TableHead>Last Out</TableHead>
                        <TableHead className="text-right">Worked</TableHead>
                        <TableHead className="text-right">Late</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(monthly?.days ?? []).map((day) => {
                        const meta = day.status ? ATTENDANCE_STATUS_META[day.status] : null;
                        const canRegDay =
                          canSelfRegularize &&
                          monthly?.monthLock.status !== 'locked' &&
                          day.attendanceDate <= (monthly?.todayIst ?? '') &&
                          (day.status === 'missed_punch' || day.status === 'absent');
                        return (
                          <TableRow key={day.attendanceDate}>
                            <TableCell className="font-mono text-xs">{day.attendanceDate}</TableCell>
                            <TableCell>
                              {meta ? (
                                <Badge variant="outline" className={meta.badgeClass}>
                                  {meta.label}
                                </Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="font-mono text-xs">
                              {formatIstTime(day.firstInAt)}
                            </TableCell>
                            <TableCell className="font-mono text-xs">
                              {formatIstTime(day.lastOutAt)}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">
                              {day.workedMinutes > 0 ? formatMinutesHm(day.workedMinutes) : '—'}
                            </TableCell>
                            <TableCell className="text-right font-mono text-xs">
                              {day.isLate ? `${day.lateMinutes}m` : '—'}
                            </TableCell>
                            <TableCell className="text-right">
                              {canRegDay ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openRegularizeModal(day.attendanceDate, day.status)}
                                >
                                  Request Regularization
                                </Button>
                              ) : day.approvedRegularizationId ? (
                                <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                                  <CheckCircle2 className="size-3.5" /> Regularized
                                </span>
                              ) : null}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* Quick Regularization Request Dialog */}
      <Dialog open={regModalOpen} onOpenChange={setRegModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request Attendance Regularization</DialogTitle>
            <DialogDescription>
              Submit a missed-punch or on-duty correction for approval by your manager or HR.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3 py-1"
            onSubmit={regForm.handleSubmit((vals) => regMutation.mutate(vals))}
          >
            <div className="space-y-1">
              <Label htmlFor="my-reg-date">Attendance Date</Label>
              <Input id="my-reg-date" type="date" {...regForm.register('attendanceDate')} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="my-reg-type">Request Type</Label>
              <Select
                value={regForm.watch('requestType')}
                onValueChange={(v) =>
                  regForm.setValue('requestType', v as RegModalFormValues['requestType'])
                }
              >
                <SelectTrigger id="my-reg-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="missed_punch">Missed Punch</SelectItem>
                  <SelectItem value="on_duty">On Duty (Field / Visit)</SelectItem>
                  <SelectItem value="status_correction">Status Correction</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {regForm.watch('requestType') === 'missed_punch' ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="my-reg-in">In Time (IST)</Label>
                  <Input id="my-reg-in" type="time" {...regForm.register('inTimeHHMM')} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="my-reg-out">Out Time (IST)</Label>
                  <Input id="my-reg-out" type="time" {...regForm.register('outTimeHHMM')} />
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <Label htmlFor="my-reg-status">Requested Status</Label>
                <Select
                  value={regForm.watch('requestedStatus') ?? 'on_duty'}
                  onValueChange={(v) =>
                    regForm.setValue('requestedStatus', v as 'present' | 'half_day' | 'on_duty')
                  }
                >
                  <SelectTrigger id="my-reg-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="on_duty">On Duty</SelectItem>
                    <SelectItem value="present">Present</SelectItem>
                    <SelectItem value="half_day">Half Day</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="my-reg-reason">Reason *</Label>
              <Textarea
                id="my-reg-reason"
                rows={3}
                placeholder="Explain the missed punch or site duty..."
                {...regForm.register('reason')}
              />
              {regForm.formState.errors.reason && (
                <p className="text-xs text-destructive">{regForm.formState.errors.reason.message}</p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRegModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={regMutation.isPending}>
                {regMutation.isPending ? 'Submitting...' : 'Submit Request'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <UploadedFilePreviewDialog
        open={Boolean(previewPunchId)}
        onOpenChange={(nextOpen) => !nextOpen && setPreviewPunchId(null)}
        title="My Field Punch Photo"
        description="Uploaded field check-in photo"
        src={previewPunchId ? hrAttendancePunchPhotoUrl(previewPunchId, true) : undefined}
        mimeType="image/jpeg"
        downloadHref={previewPunchId ? hrAttendancePunchPhotoUrl(previewPunchId, false) : undefined}
      />
    </div>
  );
}
