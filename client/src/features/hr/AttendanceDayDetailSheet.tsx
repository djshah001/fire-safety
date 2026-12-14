import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  Camera,
  Clock,
  Lock,
  MapPin,
  ShieldAlert,
} from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  ATTENDANCE_STATUS_META,
  formatMinutesHm,
  hrAttendanceDayDetailQuery,
  hrAttendancePunchPhotoUrl,
  overrideAttendanceDay,
  type HrDailyAttendanceStatus,
} from '@/api/hrAttendance';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { UploadedFilePreviewDialog } from '@/components/ImagePreview';
import { Label } from '@/components/ui/label';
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
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';

const overrideFormSchema = z.object({
  status: z.enum([
    'present',
    'half_day',
    'absent',
    'in_progress',
    'on_leave',
    'holiday',
    'week_off',
    'on_duty',
    'missed_punch',
  ]),
  overrideReason: z.string().trim().min(3, 'Enter an override reason (min 3 characters).'),
});

type OverrideFormValues = z.infer<typeof overrideFormSchema>;

function formatIstTimeOnly(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(new Date(iso));
}

export function AttendanceDayDetailSheet(props: {
  employeeId: string | null;
  attendanceDate: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const perms = user?.permissions ?? [];
  const canManage = perms.includes('system.access.all') || perms.includes('hr.attendance.manage');

  const detailQuery = useQuery(
    hrAttendanceDayDetailQuery(
      props.employeeId ?? '',
      props.attendanceDate ?? '',
      props.open && Boolean(props.employeeId && props.attendanceDate),
    ),
  );

  const [previewPunchId, setPreviewPunchId] = useState<string | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  const form = useForm<OverrideFormValues>({
    resolver: zodResolver(overrideFormSchema),
    defaultValues: {
      status: 'present',
      overrideReason: '',
    },
  });

  useEffect(() => {
    if (detailQuery.data) {
      form.reset({
        status: detailQuery.data.dailyAttendance.status,
        overrideReason: detailQuery.data.dailyAttendance.overrideReason ?? '',
      });
      setOverrideError(null);
    }
  }, [detailQuery.data, form]);

  const overrideMutation = useMutation({
    mutationFn: async (values: OverrideFormValues) => {
      if (!props.employeeId || !props.attendanceDate || !detailQuery.data) {
        throw new Error('Attendance record is not loaded.');
      }
      return overrideAttendanceDay(props.employeeId, props.attendanceDate, {
        status: values.status,
        overrideReason: values.overrideReason,
        expectedVersion: detailQuery.data.dailyAttendance.rowVersion,
      });
    },
    onSuccess: () => {
      toast.success('Attendance status updated.');
      setOverrideError(null);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    },
    onError: (err) => {
      setOverrideError(getApiErrorMessage(err));
    },
  });

  const data = detailQuery.data;
  const isMonthLocked = data?.monthLock.status === 'locked';
  const statusMeta = data ? ATTENDANCE_STATUS_META[data.dailyAttendance.status] : null;

  return (
    <>
      <Sheet open={props.open} onOpenChange={props.onOpenChange}>
        <SheetContent className="sm:max-w-2xl h-full flex flex-col p-0 gap-0">
          <SheetHeader className="border-b px-6 py-4 pr-14 shrink-0">
            <SheetTitle className="flex flex-wrap items-center gap-2">
              <span>{data ? `${data.employee.employeeCode} · ${data.employee.fullName}` : 'Attendance Day Detail'}</span>
              {statusMeta && (
                <Badge variant="outline" className={statusMeta.badgeClass}>
                  {statusMeta.code} · {statusMeta.label}
                </Badge>
              )}
              {isMonthLocked && (
                <Badge variant="secondary" className="gap-1">
                  <Lock className="size-3" /> Locked Month
                </Badge>
              )}
            </SheetTitle>
            <SheetDescription>
              {props.attendanceDate ?? ''}
              {data?.shift ? ` · Shift ${data.shift.code} (${data.shift.startTime}–${data.shift.endTime} IST)` : ''}
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
            {detailQuery.isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-32 w-full" />
              </div>
            ) : detailQuery.isError ? (
              <Alert variant="destructive">
                <AlertTitle>Unable to load day detail</AlertTitle>
                <AlertDescription>{getApiErrorMessage(detailQuery.error)}</AlertDescription>
              </Alert>
            ) : data ? (
              <>
                {(data.dailyAttendance.workedOnHoliday || data.dailyAttendance.workedOnWeekOff) && (
                  <Alert>
                    <Clock className="size-4" />
                    <AlertTitle>
                      {data.dailyAttendance.workedOnHoliday ? 'Worked on Holiday' : 'Worked on Week-Off'}
                    </AlertTitle>
                    <AlertDescription className="text-xs">
                      Punches recorded on a non-working day are flagged for downstream HR review.
                    </AlertDescription>
                  </Alert>
                )}

                {data.dailyAttendance.isManualOverride && (
                  <Alert>
                    <ShieldAlert className="size-4" />
                    <AlertTitle>Manual HR Override Active</AlertTitle>
                    <AlertDescription className="text-xs">
                      Reason: <strong>{data.dailyAttendance.overrideReason}</strong>
                      {data.dailyAttendance.overriddenByName
                        ? ` · By ${data.dailyAttendance.overriddenByName}`
                        : ''}
                    </AlertDescription>
                  </Alert>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-lg border bg-muted/20 p-4 text-xs">
                  <div>
                    <p className="text-muted-foreground">First In</p>
                    <p className="font-mono font-semibold text-sm">
                      {formatIstTimeOnly(data.dailyAttendance.firstInAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Last Out</p>
                    <p className="font-mono font-semibold text-sm">
                      {formatIstTimeOnly(data.dailyAttendance.lastOutAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Worked / Gross</p>
                    <p className="font-mono font-semibold text-sm">
                      {formatMinutesHm(data.dailyAttendance.workedMinutes)} /{' '}
                      {formatMinutesHm(data.dailyAttendance.grossMinutes)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Late Arrival</p>
                    <p className="font-mono font-medium">
                      {data.dailyAttendance.isLate
                        ? `${data.dailyAttendance.lateMinutes}m late`
                        : 'On time (0m)'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Early Exit</p>
                    <p className="font-mono font-medium">
                      {data.dailyAttendance.earlyExitMinutes > 0
                        ? `${data.dailyAttendance.earlyExitMinutes}m`
                        : '0m'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Overtime</p>
                    <p className="font-mono font-medium">
                      {data.dailyAttendance.overtimeMinutes > 0
                        ? formatMinutesHm(data.dailyAttendance.overtimeMinutes)
                        : '0m'}
                    </p>
                  </div>
                </div>

                {/* Raw Punch Timeline */}
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                    Punch Timeline ({data.punches.length})
                  </h4>
                  {data.punches.length === 0 ? (
                    <p className="text-xs text-muted-foreground rounded-md border p-3">
                      No raw punches recorded for this attendance date.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {data.punches.map((punch) => (
                        <div
                          key={punch.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-xs"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-sm">
                                {formatIstTimeOnly(punch.punchedAt)}
                              </span>
                              <Badge variant="outline" className="uppercase text-[10px]">
                                {punch.direction}
                              </Badge>
                              <Badge variant="secondary" className="text-[10px]">
                                {punch.source.replace(/_/g, ' ')}
                              </Badge>
                              {punch.isDebounced && (
                                <Badge variant="destructive" className="text-[10px]">
                                  Debounced (&le;2m)
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                              {punch.deviceLabel && <span>Device: {punch.deviceLabel}</span>}
                              {punch.latitude !== null && punch.longitude !== null && (
                                <span className="inline-flex items-center gap-1 font-mono">
                                  <MapPin className="size-3" />
                                  {punch.latitude.toFixed(5)}, {punch.longitude.toFixed(5)}
                                  {punch.locationAccuracyMeters !== null
                                    ? ` (±${punch.locationAccuracyMeters}m)`
                                    : ''}
                                </span>
                              )}
                              {punch.notes && <span>Note: {punch.notes}</span>}
                            </div>
                          </div>
                          {punch.hasPhoto && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setPreviewPunchId(punch.id)}
                            >
                              <Camera className="mr-1.5 size-3.5" />
                              View Photo
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Regularization History for Day */}
                {data.regularizations.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                      Regularization Requests ({data.regularizations.length})
                    </h4>
                    <div className="space-y-2">
                      {data.regularizations.map((reg) => (
                        <div key={reg.id} className="rounded-md border p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-semibold">{reg.requestNumber}</span>
                            <Badge variant="outline" className="capitalize">
                              {reg.status}
                            </Badge>
                          </div>
                          <p className="text-muted-foreground">
                            Type: {reg.requestType.replace(/_/g, ' ')}
                            {reg.requestedStatus ? ` -> ${reg.requestedStatus}` : ''}
                          </p>
                          <p>{reg.reason}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Manual Override Form */}
                {canManage && (
                  <div className="border-t pt-4">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                      HR Manual Status Override
                    </h4>
                    {isMonthLocked ? (
                      <Alert>
                        <Lock className="size-4" />
                        <AlertDescription className="text-xs">
                          Month {data.monthLock.year}-{String(data.monthLock.month).padStart(2, '0')} is locked. Unlock the month before modifying attendance.
                        </AlertDescription>
                      </Alert>
                    ) : (
                      <form
                        className="space-y-3"
                        onSubmit={form.handleSubmit((vals) => overrideMutation.mutate(vals))}
                      >
                        {overrideError && (
                          <Alert variant="destructive">
                            <AlertDescription className="text-xs">{overrideError}</AlertDescription>
                          </Alert>
                        )}
                        <div className="space-y-1">
                          <Label htmlFor="att-override-status">New Status</Label>
                          <Select
                            value={form.watch('status')}
                            onValueChange={(v) => form.setValue('status', v as HrDailyAttendanceStatus)}
                          >
                            <SelectTrigger id="att-override-status">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(ATTENDANCE_STATUS_META).map(([key, meta]) => (
                                <SelectItem key={key} value={key}>
                                  {meta.code} · {meta.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="att-override-reason">Override Reason *</Label>
                          <Textarea
                            id="att-override-reason"
                            rows={2}
                            placeholder="Explain why HR is manually overriding this day..."
                            {...form.register('overrideReason')}
                          />
                          {form.formState.errors.overrideReason && (
                            <p className="text-xs text-destructive">
                              {form.formState.errors.overrideReason.message}
                            </p>
                          )}
                        </div>
                        <div className="flex justify-end">
                          <Button type="submit" size="sm" disabled={overrideMutation.isPending}>
                            {overrideMutation.isPending ? 'Saving...' : 'Save Override'}
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <UploadedFilePreviewDialog
        open={Boolean(previewPunchId)}
        onOpenChange={(nextOpen) => !nextOpen && setPreviewPunchId(null)}
        title="Field Punch Photo"
        description="Foreground check-in verification photo (EXIF preserved)"
        src={previewPunchId ? hrAttendancePunchPhotoUrl(previewPunchId, true) : undefined}
        mimeType="image/jpeg"
        downloadHref={previewPunchId ? hrAttendancePunchPhotoUrl(previewPunchId, false) : undefined}
      />
    </>
  );
}
