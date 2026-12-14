import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Check, ClipboardCheck, Plus, X } from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import { hrEmployeesQuery } from '@/api/hr';
import {
  cancelAttendanceRegularization,
  createAttendanceRegularization,
  decideAttendanceRegularization,
  hrAttendanceRegularizationsQuery,
  type AttendanceRegularizationDto,
  type HrRegularizationRequestedStatus,
  type HrRegularizationStatus,
  type HrRegularizationType,
} from '@/api/hrAttendance';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

const createRegularizationSchema = z
  .object({
    employeeId: z.string().optional(),
    attendanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter date (YYYY-MM-DD).'),
    requestType: z.enum(['missed_punch', 'on_duty', 'status_correction']),
    requestedInTime: z.string().optional(),
    requestedOutTime: z.string().optional(),
    requestedStatus: z.enum(['present', 'half_day', 'on_duty']).optional(),
    reason: z.string().trim().min(5, 'Reason must be at least 5 characters.'),
  })
  .superRefine((vals, ctx) => {
    if (vals.requestType === 'missed_punch') {
      if (!vals.requestedInTime) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['requestedInTime'],
          message: 'In-time is required for missed punch requests.',
        });
      }
      if (!vals.requestedOutTime) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['requestedOutTime'],
          message: 'Out-time is required for missed punch requests.',
        });
      }
    } else if (!vals.requestedStatus) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requestedStatus'],
        message: 'Requested status is required.',
      });
    }
  });

type CreateRegularizationValues = z.infer<typeof createRegularizationSchema>;

const rejectSchema = z.object({
  decisionReason: z.string().trim().min(3, 'Enter a rejection reason (min 3 characters).'),
});

type RejectValues = z.infer<typeof rejectSchema>;

function nextCalendarDate(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  const y = parts[0] ?? 2026;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10);
}

function statusBadgeVariant(
  status: HrRegularizationStatus,
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'approved') return 'default';
  if (status === 'rejected') return 'destructive';
  if (status === 'cancelled') return 'outline';
  return 'secondary';
}

export function AttendanceRegularizationsPage() {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const perms = user?.permissions ?? [];
  const hasPerm = (code: string) =>
    perms.includes('system.access.all') || perms.includes(code);

  const canSelfRegularize = hasPerm('hr.attendance.self.regularize');
  const canApproveTeam = hasPerm('hr.attendance.approve');
  const canManage = hasPerm('hr.attendance.manage');
  const canReadEmployees = hasPerm('hr.employee.read');

  const todayIst = useMemo(
    () =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date()),
    [],
  );

  const [scope, setScope] = useState<'me' | 'team' | 'all'>(
    canManage ? 'all' : canApproveTeam ? 'team' : 'me',
  );
  const [statusFilter, setStatusFilter] = useState<HrRegularizationStatus | 'all'>('pending');
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AttendanceRegularizationDto | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);

  const regQuery = useQuery(
    hrAttendanceRegularizationsQuery({
      status: statusFilter,
      scope,
      limit: 50,
      offset: 0,
    }),
  );

  const employeesQuery = useQuery({
    ...hrEmployeesQuery({ page: 1, pageSize: 100 }),
    enabled: canManage && canReadEmployees && createOpen,
  });

  const createForm = useForm<CreateRegularizationValues>({
    resolver: zodResolver(createRegularizationSchema),
    defaultValues: {
      employeeId: '',
      attendanceDate: todayIst,
      requestType: 'missed_punch',
      requestedInTime: '09:30',
      requestedOutTime: '18:30',
      requestedStatus: 'on_duty',
      reason: '',
    },
  });

  const rejectForm = useForm<RejectValues>({
    resolver: zodResolver(rejectSchema),
    defaultValues: { decisionReason: '' },
  });

  const createMutation = useMutation({
    mutationFn: (vals: CreateRegularizationValues) => {
      const isMissedPunch = vals.requestType === 'missed_punch';
      const inTime = vals.requestedInTime?.trim();
      const outTime = vals.requestedOutTime?.trim();
      const outDate =
        isMissedPunch && inTime && outTime && outTime <= inTime
          ? nextCalendarDate(vals.attendanceDate)
          : vals.attendanceDate;
      return createAttendanceRegularization({
        employeeId: canManage && vals.employeeId ? vals.employeeId : undefined,
        attendanceDate: vals.attendanceDate,
        requestType: vals.requestType as HrRegularizationType,
        requestedInAt: isMissedPunch && inTime ? `${vals.attendanceDate}T${inTime}:00+05:30` : undefined,
        requestedOutAt: isMissedPunch && outTime ? `${outDate}T${outTime}:00+05:30` : undefined,
        requestedStatus: !isMissedPunch
          ? (vals.requestedStatus as HrRegularizationRequestedStatus)
          : undefined,
        reason: vals.reason.trim(),
      });
    },
    onSuccess: (created) => {
      setCreateError(null);
      setCreateOpen(false);
      createForm.reset({
        employeeId: '',
        attendanceDate: todayIst,
        requestType: 'missed_punch',
        requestedInTime: '09:30',
        requestedOutTime: '18:30',
        requestedStatus: 'on_duty',
        reason: '',
      });
      toast.success(`Submitted regularization ${created.requestNumber}.`);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
      void queryClient.invalidateQueries({ queryKey: ['platform', 'approvals'] });
    },
    onError: (err) => {
      setCreateError(getApiErrorMessage(err, 'Failed to submit regularization request.'));
    },
  });

  const decideMutation = useMutation({
    mutationFn: (args: {
      id: string;
      decision: 'approve' | 'reject';
      decisionReason?: string;
      expectedVersion: number;
    }) =>
      decideAttendanceRegularization(args.id, {
        decision: args.decision,
        decisionReason: args.decisionReason,
        expectedVersion: args.expectedVersion,
      }),
    onSuccess: (updated) => {
      setRejectError(null);
      setRejectTarget(null);
      rejectForm.reset({ decisionReason: '' });
      toast.success(`Regularization ${updated.requestNumber} marked ${updated.status}.`);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
      void queryClient.invalidateQueries({ queryKey: ['platform', 'approvals'] });
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err, 'Unable to record decision.');
      if (rejectTarget) {
        setRejectError(msg);
      } else {
        toast.error(msg);
      }
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (item: AttendanceRegularizationDto) =>
      cancelAttendanceRegularization(item.id, item.rowVersion),
    onSuccess: (updated) => {
      toast.success(`Cancelled regularization ${updated.requestNumber}.`);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
      void queryClient.invalidateQueries({ queryKey: ['platform', 'approvals'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to cancel regularization.'));
    },
  });

  const watchedRequestType = createForm.watch('requestType');
  const items = regQuery.data?.items ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight flex items-center gap-2">
            <ClipboardCheck className="size-5 text-primary" />
            Attendance Regularizations
          </h1>
          <p className="text-sm text-muted-foreground">
            Submit and review missed punch, on-duty, and attendance status correction requests.
          </p>
        </div>

        {(canSelfRegularize || canManage) && (
          <Button
            size="sm"
            onClick={() => {
              setCreateError(null);
              setCreateOpen(true);
            }}
          >
            <Plus className="mr-1.5 size-3.5" />
            New Request
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={scope} onValueChange={(v) => setScope(v as 'me' | 'team' | 'all')}>
          <TabsList>
            <TabsTrigger value="me">My Requests</TabsTrigger>
            {canApproveTeam && <TabsTrigger value="team">Team Approvals</TabsTrigger>}
            {canManage && <TabsTrigger value="all">All Company</TabsTrigger>}
          </TabsList>
        </Tabs>

        <div className="w-48">
          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as HrRegularizationStatus | 'all')}
          >
            <SelectTrigger aria-label="Status filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
              <SelectItem value="all">All Statuses</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {regQuery.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : regQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Failed to load regularizations</AlertTitle>
          <AlertDescription>
            {getApiErrorMessage(regQuery.error, 'Could not load regularization requests.')}
          </AlertDescription>
        </Alert>
      ) : items.length === 0 ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          No regularization requests found for this view.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <th className="px-3 py-2">Request #</th>
                <th className="px-3 py-2">Employee</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Type &amp; Details</th>
                <th className="px-3 py-2">Reason</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const isOwnRequest =
                  item.requestedByUserId === user?.id || item.employeeUserId === user?.id;
                const canDecide =
                  item.status === 'pending' &&
                  (canApproveTeam || canManage) &&
                  (!isOwnRequest || hasPerm('system.access.all'));
                const canCancel = item.status === 'pending' && item.requestedByUserId === user?.id;

                return (
                  <tr key={item.id} className="border-b last:border-b-0">
                    <td className="px-3 py-2.5 font-mono text-xs">{item.requestNumber}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium">{item.employeeName}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {item.employeeCode}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs">{item.attendanceDate}</td>
                    <td className="px-3 py-2.5 text-xs">
                      <div className="font-medium capitalize">
                        {item.requestType.replace(/_/g, ' ')}
                      </div>
                      {item.requestedStatus && (
                        <div className="text-muted-foreground">
                          Requested: {item.requestedStatus.replace(/_/g, ' ')}
                        </div>
                      )}
                      {(item.requestedInAt || item.requestedOutAt) && (
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {item.requestedInAt ? item.requestedInAt.slice(11, 16) : '—'} –{' '}
                          {item.requestedOutAt ? item.requestedOutAt.slice(11, 16) : '—'} IST
                        </div>
                      )}
                    </td>
                    <td className="max-w-xs px-3 py-2.5 text-xs">
                      <p className="line-clamp-2">{item.reason}</p>
                      {item.decisionReason && (
                        <p className="mt-1 text-muted-foreground">
                          Decision note: {item.decisionReason}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge variant={statusBadgeVariant(item.status)} className="capitalize">
                        {item.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex justify-end gap-1.5">
                        {canDecide && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={decideMutation.isPending}
                              onClick={() =>
                                decideMutation.mutate({
                                  id: item.id,
                                  decision: 'approve',
                                  expectedVersion: item.rowVersion,
                                })
                              }
                            >
                              <Check className="mr-1 size-3.5" />
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={decideMutation.isPending}
                              onClick={() => {
                                setRejectError(null);
                                rejectForm.reset({ decisionReason: '' });
                                setRejectTarget(item);
                              }}
                            >
                              <X className="mr-1 size-3.5" />
                              Reject
                            </Button>
                          </>
                        )}
                        {canCancel && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={cancelMutation.isPending}
                            onClick={() => cancelMutation.mutate(item)}
                          >
                            Cancel
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* New Regularization Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Attendance Regularization Request</DialogTitle>
            <DialogDescription>
              Submit a missed punch correction, on-duty assignment, or status adjustment (IST).
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={createForm.handleSubmit((vals) => createMutation.mutate(vals))}
            className="space-y-3"
          >
            {createError && (
              <Alert variant="destructive">
                <AlertDescription>{createError}</AlertDescription>
              </Alert>
            )}

            {canManage && canReadEmployees && (
              <div className="space-y-1.5">
                <Label>Employee (leave default for self)</Label>
                <Select
                  value={createForm.watch('employeeId') || 'self'}
                  onValueChange={(v) => createForm.setValue('employeeId', v === 'self' ? '' : v)}
                >
                  <SelectTrigger aria-label="Employee">
                    <SelectValue placeholder="Self" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="self">My Linked Profile</SelectItem>
                    {(employeesQuery.data?.items ?? []).map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.employeeCode} — {emp.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="reg-date">Attendance Date</Label>
                <Input id="reg-date" type="date" {...createForm.register('attendanceDate')} />
                {createForm.formState.errors.attendanceDate && (
                  <p className="text-xs text-destructive">
                    {createForm.formState.errors.attendanceDate.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label>Request Type</Label>
                <Select
                  value={watchedRequestType}
                  onValueChange={(v) =>
                    createForm.setValue('requestType', v as HrRegularizationType)
                  }
                >
                  <SelectTrigger aria-label="Request Type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="missed_punch">Missed Punch</SelectItem>
                    <SelectItem value="on_duty">On Duty</SelectItem>
                    <SelectItem value="status_correction">Status Correction</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {watchedRequestType === 'missed_punch' ? (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="reg-in-time">Requested In (IST)</Label>
                  <Input
                    id="reg-in-time"
                    type="time"
                    {...createForm.register('requestedInTime')}
                  />
                  {createForm.formState.errors.requestedInTime && (
                    <p className="text-xs text-destructive">
                      {createForm.formState.errors.requestedInTime.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="reg-out-time">Requested Out (IST)</Label>
                  <Input
                    id="reg-out-time"
                    type="time"
                    {...createForm.register('requestedOutTime')}
                  />
                  {createForm.formState.errors.requestedOutTime && (
                    <p className="text-xs text-destructive">
                      {createForm.formState.errors.requestedOutTime.message}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label>Requested Status</Label>
                <Select
                  value={createForm.watch('requestedStatus') ?? 'on_duty'}
                  onValueChange={(v) =>
                    createForm.setValue(
                      'requestedStatus',
                      v as HrRegularizationRequestedStatus,
                    )
                  }
                >
                  <SelectTrigger aria-label="Requested Status">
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

            <div className="space-y-1.5">
              <Label htmlFor="reg-reason">Reason (min 5 characters)</Label>
              <Textarea
                id="reg-reason"
                rows={3}
                placeholder="Explain the missed punch or on-duty site visit..."
                {...createForm.register('reason')}
              />
              {createForm.formState.errors.reason && (
                <p className="text-xs text-destructive">
                  {createForm.formState.errors.reason.message}
                </p>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Submitting...' : 'Submit Request'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reject Reason Dialog */}
      <Dialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject Regularization {rejectTarget?.requestNumber}</DialogTitle>
            <DialogDescription>
              Provide a clear rejection reason for {rejectTarget?.employeeName}.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={rejectForm.handleSubmit((vals) => {
              if (!rejectTarget) return;
              decideMutation.mutate({
                id: rejectTarget.id,
                decision: 'reject',
                decisionReason: vals.decisionReason.trim(),
                expectedVersion: rejectTarget.rowVersion,
              });
            })}
            className="space-y-3"
          >
            {rejectError && (
              <Alert variant="destructive">
                <AlertDescription>{rejectError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="reg-reject-reason">Rejection Reason (min 3 characters)</Label>
              <Textarea
                id="reg-reject-reason"
                rows={3}
                placeholder="Reason for rejecting..."
                {...rejectForm.register('decisionReason')}
              />
              {rejectForm.formState.errors.decisionReason && (
                <p className="text-xs text-destructive">
                  {rejectForm.formState.errors.decisionReason.message}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={decideMutation.isPending}>
                {decideMutation.isPending ? 'Rejecting...' : 'Confirm Reject'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
