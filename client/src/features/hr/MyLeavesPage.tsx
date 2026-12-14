import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  AlertTriangle,
  CalendarOff,
  Eye,
  FileText,
  History,
  Paperclip,
  Plus,
  Upload,
  XCircle,
} from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import { hrEmployeesQuery } from '@/api/hr';
import {
  cancelLeaveRequest,
  hrLeaveBalanceLedgerQuery,
  hrLeaveRequestsQuery,
  hrMyLeaveBalancesQuery,
  LEAVE_STATUS_META,
  LEDGER_ENTRY_LABELS,
  leaveRequestAttachmentUrl,
  previewLeaveRequest,
  submitLeaveRequest,
  uploadLeaveRequestAttachment,
  type HrLeaveBalanceDto,
  type HrLeavePreviewResponse,
  type HrLeaveSession,
} from '@/api/hrLeaves';
import { UploadedFilePreviewDialog } from '@/components/ImagePreview';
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
import { Textarea } from '@/components/ui/textarea';

const applyLeaveSchema = z.object({
  leaveTypeId: z.string().min(1, 'Select a leave type.'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter start date (YYYY-MM-DD).'),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter end date (YYYY-MM-DD).'),
  startSession: z.enum(['full', 'first_half', 'second_half']),
  endSession: z.enum(['full', 'first_half', 'second_half']),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters.').max(1000),
  coveringUserId: z.string().optional(),
});

type ApplyLeaveFormValues = z.infer<typeof applyLeaveSchema>;

function currentIstYear(): number {
  const ist = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
  }).format(new Date());
  return Number(ist);
}

function todayIstDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function MyLeavesPage() {
  const queryClient = useQueryClient();
  const meQuery = useQuery(currentUserQuery);
  const perms = meQuery.data?.permissions ?? [];
  const isAdmin = perms.includes('system.access.all');
  const canApply = isAdmin || perms.includes('hr.leave.self.apply');

  const [year, setYear] = useState<number>(currentIstYear);
  const [applyOpen, setApplyOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<HrLeavePreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [ledgerBalance, setLedgerBalance] = useState<HrLeaveBalanceDto | null>(null);
  const [attachTargetId, setAttachTargetId] = useState<string | null>(null);
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<{
    id: string;
    name: string;
    mimeType: string | null;
  } | null>(null);

  const balancesQuery = useQuery(hrMyLeaveBalancesQuery(year));
  const requestsQuery = useQuery(
    hrLeaveRequestsQuery({ status: 'all', scope: 'me', year, limit: 50, offset: 0 }),
  );
  const ledgerQuery = useQuery(hrLeaveBalanceLedgerQuery(ledgerBalance?.id ?? null));
  const colleaguesQuery = useQuery({
    ...hrEmployeesQuery({ hasLoginAccount: true, pageSize: 100 }),
    enabled: applyOpen && (isAdmin || perms.includes('hr.employee.read')),
  });

  const defaultDate = todayIstDate();
  const form = useForm<ApplyLeaveFormValues>({
    resolver: zodResolver(applyLeaveSchema),
    defaultValues: {
      leaveTypeId: '',
      startDate: defaultDate,
      endDate: defaultDate,
      startSession: 'full',
      endSession: 'full',
      reason: '',
      coveringUserId: '',
    },
  });

  const watchedLeaveTypeId = form.watch('leaveTypeId');
  const watchedStart = form.watch('startDate');
  const watchedEnd = form.watch('endDate');
  const watchedStartSession = form.watch('startSession');
  const watchedEndSession = form.watch('endSession');

  useEffect(() => {
    if (!applyOpen || !watchedLeaveTypeId || !watchedStart || !watchedEnd) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await previewLeaveRequest({
          leaveTypeId: watchedLeaveTypeId,
          startDate: watchedStart,
          endDate: watchedEnd,
          startSession: watchedStartSession as HrLeaveSession,
          endSession: watchedEndSession as HrLeaveSession,
        });
        setPreview(res);
        setPreviewError(null);
      } catch (err) {
        setPreview(null);
        setPreviewError(getApiErrorMessage(err, 'Invalid leave selection.'));
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [
    applyOpen,
    watchedLeaveTypeId,
    watchedStart,
    watchedEnd,
    watchedStartSession,
    watchedEndSession,
  ]);

  const submitMutation = useMutation({
    mutationFn: async (vals: ApplyLeaveFormValues) =>
      submitLeaveRequest({
        leaveTypeId: vals.leaveTypeId,
        startDate: vals.startDate,
        endDate: vals.endDate,
        startSession: vals.startSession,
        endSession: vals.endSession,
        reason: vals.reason,
        coveringUserId: vals.coveringUserId || null,
        file: selectedFile,
      }),
    onSuccess: async (created) => {
      toast.success(`Leave request ${created.requestNumber} submitted.`);
      setApplyOpen(false);
      setSelectedFile(null);
      form.reset();
      await queryClient.invalidateQueries({ queryKey: ['hr', 'leaves'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not submit leave request.'));
    },
  });

  const uploadAttachMutation = useMutation({
    mutationFn: async () => {
      if (!attachTargetId || !attachFile) return null;
      return uploadLeaveRequestAttachment(attachTargetId, attachFile);
    },
    onSuccess: async () => {
      toast.success('Supporting document uploaded.');
      setAttachTargetId(null);
      setAttachFile(null);
      await queryClient.invalidateQueries({ queryKey: ['hr', 'leaves'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not upload supporting document.'));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      cancelLeaveRequest(id, version),
    onSuccess: async (updated) => {
      toast.success(`Leave request ${updated.requestNumber} cancelled.`);
      await queryClient.invalidateQueries({ queryKey: ['hr', 'leaves'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not cancel leave request.'));
    },
  });

  const data = balancesQuery.data;
  const linkedEmp = data?.linkedEmployee ?? null;
  const balances = data?.balances ?? [];
  const leaveTypes = data?.leaveTypes ?? [];
  const requests = requestsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">My Leaves &amp; Balances</h1>
          <p className="text-xs text-muted-foreground">
            View annual quotas, ledger history, and submit leave applications (IST calendar).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-[110px]" aria-label="Leave year">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[currentIstYear() - 1, currentIstYear(), currentIstYear() + 1].map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {canApply && linkedEmp && (
            <Button
              size="sm"
              onClick={() => {
                setSelectedFile(null);
                setPreview(null);
                setPreviewError(null);
                form.reset({
                  leaveTypeId: leaveTypes[0]?.id ?? '',
                  startDate: defaultDate,
                  endDate: defaultDate,
                  startSession: 'full',
                  endSession: 'full',
                  reason: '',
                  coveringUserId: '',
                });
                setApplyOpen(true);
              }}
            >
              <Plus className="mr-1.5 size-4" />
              Apply Leave
            </Button>
          )}
        </div>
      </div>

      {balancesQuery.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      ) : balancesQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load balances</AlertTitle>
          <AlertDescription>{getApiErrorMessage(balancesQuery.error)}</AlertDescription>
        </Alert>
      ) : !linkedEmp ? (
        <Alert>
          <CalendarOff className="size-4" />
          <AlertTitle>No HR Employee Profile Linked</AlertTitle>
          <AlertDescription>
            Your login account is not linked to an HR employee profile. Contact HR to link your profile before applying for leave.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {balances.length === 0 ? (
              <Card className="sm:col-span-2 lg:col-span-5">
                <CardContent className="py-6 text-center text-xs text-muted-foreground">
                  No leave balances initialized for {year}. Paid leaves require HR year initialization (unpaid Loss of Pay remains available if active).
                </CardContent>
              </Card>
            ) : (
              balances.map((bal) => (
                <Card key={bal.id} className="flex flex-col justify-between">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {bal.leaveTypeCode}
                      </Badge>
                      <Badge variant={bal.isPaid ? 'secondary' : 'outline'} className="text-[10px]">
                        {bal.isPaid ? 'Paid' : 'Unpaid'}
                      </Badge>
                    </div>
                    <CardTitle className="mt-1 text-sm">{bal.leaveTypeName}</CardTitle>
                    <div className="font-mono text-2xl font-bold tabular-nums">
                      {bal.availableDays}
                      <span className="ml-1 text-xs font-normal text-muted-foreground">days left</span>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 pt-0 text-[11px] text-muted-foreground">
                    <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono">
                      <span>Opening: {bal.openingDays}</span>
                      <span>Granted: {bal.accruedDays}</span>
                      <span>Carry Fwd: {bal.carryForwardDays}</span>
                      <span>Adj: {bal.adjustedDays}</span>
                      <span>Used: {bal.usedDays}</span>
                      <span>Pending: {bal.pendingDays}</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-full justify-start px-1.5 text-xs"
                      onClick={() => setLedgerBalance(bal)}
                    >
                      <History className="mr-1.5 size-3" />
                      View Ledger
                    </Button>
                  </CardContent>
                </Card>
              ))
            )}
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">My Leave Applications ({year})</CardTitle>
              <CardDescription>
                Pending requests reserve balance immediately; upload medical certificates anytime prior to approval.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {requestsQuery.isLoading ? (
                <Skeleton className="h-32 w-full" />
              ) : requests.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No leave requests submitted in {year}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Request #</th>
                        <th className="py-2 pr-3 font-medium">Leave Type</th>
                        <th className="py-2 pr-3 font-medium">Period</th>
                        <th className="py-2 pr-3 font-medium">Days</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 pr-3 font-medium">Document</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {requests.map((r) => {
                        const meta = LEAVE_STATUS_META[r.status];
                        return (
                          <tr key={r.id} className="border-b last:border-b-0">
                            <td className="py-2.5 pr-3 font-mono font-semibold">{r.requestNumber}</td>
                            <td className="py-2.5 pr-3">
                              <span className="font-medium">{r.leaveTypeName}</span>
                              {r.reason && (
                                <p className="max-w-xs truncate text-[11px] text-muted-foreground">
                                  {r.reason}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 font-mono">
                              {r.startDate === r.endDate
                                ? r.startDate
                                : `${r.startDate} → ${r.endDate}`}
                              <div className="text-[10px] text-muted-foreground">
                                {r.startSession.replace('_', ' ')}
                                {r.startDate !== r.endDate ? ` / ${r.endSession.replace('_', ' ')}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono">
                              {r.totalDays}d
                              {Number(r.sandwichedDays) > 0 && (
                                <div className="text-[10px] text-amber-600">
                                  +{r.sandwichedDays}d sandwich
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                              {(r.decisionReason || r.revokeReason) && (
                                <p className="mt-0.5 max-w-[180px] truncate text-[10px] text-muted-foreground">
                                  {r.revokeReason ?? r.decisionReason}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              {r.hasAttachment ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() =>
                                    setPreviewAttachment({
                                      id: r.id,
                                      name: r.attachmentOriginalName ?? r.requestNumber,
                                      mimeType: r.attachmentMimeType,
                                    })
                                  }
                                >
                                  <Eye className="mr-1 size-3" />
                                  View
                                </Button>
                              ) : r.requiresDocument ? (
                                <Badge variant="destructive" className="text-[10px]">
                                  Required before approval
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="py-2.5 text-right">
                              <div className="flex justify-end gap-1">
                                {(r.status === 'pending' ||
                                  (r.status === 'approved' && !r.hasAttachment)) && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-7 px-2 text-xs"
                                    onClick={() => {
                                      setAttachTargetId(r.id);
                                      setAttachFile(null);
                                    }}
                                  >
                                    <Upload className="mr-1 size-3" />
                                    {r.hasAttachment ? 'Replace' : 'Upload Doc'}
                                  </Button>
                                )}
                                {r.status === 'pending' && canApply && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                                    disabled={cancelMutation.isPending}
                                    onClick={() =>
                                      cancelMutation.mutate({ id: r.id, version: r.rowVersion })
                                    }
                                  >
                                    <XCircle className="mr-1 size-3" />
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
            </CardContent>
          </Card>
        </>
      )}

      {/* Apply Leave Dialog */}
      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Apply for Leave</DialogTitle>
            <DialogDescription>
              Working days, weekends, holidays, and policy sandwich rules are computed automatically.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={form.handleSubmit((vals) => submitMutation.mutate(vals))}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label>Leave Type</Label>
              <Select
                value={watchedLeaveTypeId}
                onValueChange={(v) => form.setValue('leaveTypeId', v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose leave type" />
                </SelectTrigger>
                <SelectContent>
                  {leaveTypes.map((lt) => (
                    <SelectItem key={lt.id} value={lt.id}>
                      {lt.name} ({lt.code}) — {lt.isPaid ? 'Paid' : 'Unpaid'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="leave-start-date">Start Date</Label>
                <Input id="leave-start-date" type="date" {...form.register('startDate')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="leave-end-date">End Date</Label>
                <Input id="leave-end-date" type="date" {...form.register('endDate')} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Start Session</Label>
                <Select
                  value={watchedStartSession}
                  onValueChange={(v) => form.setValue('startSession', v as HrLeaveSession)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="full">Full Day</SelectItem>
                    {watchedStart === watchedEnd && (
                      <SelectItem value="first_half">First Half</SelectItem>
                    )}
                    <SelectItem value="second_half">Second Half</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>End Session</Label>
                <Select
                  value={watchedEndSession}
                  onValueChange={(v) => form.setValue('endSession', v as HrLeaveSession)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="full">Full Day</SelectItem>
                    <SelectItem value="first_half">First Half</SelectItem>
                    {watchedStart === watchedEnd && (
                      <SelectItem value="second_half">Second Half</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {previewError && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" />
                <AlertDescription className="text-xs">{previewError}</AlertDescription>
              </Alert>
            )}

            {preview && (
              <div className="space-y-1.5 rounded-md border bg-muted/40 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                  <span>
                    Duration: <span className="font-mono">{preview.totalDays} day(s)</span>
                    {Number(preview.sandwichedDays) > 0 &&
                      ` (includes ${preview.sandwichedDays}d sandwich off-days)`}
                  </span>
                  <span className="font-mono">
                    Balance: {preview.currentAvailable} → {preview.balanceAfter}
                  </span>
                </div>
                {preview.documentRequired && (
                  <p className="text-amber-700 dark:text-amber-400">
                    <FileText className="mr-1 inline size-3.5" />
                    Supporting / medical document is required before this leave can be approved.
                  </p>
                )}
                {preview.overlapWarnings.length > 0 && (
                  <p className="text-destructive">{preview.overlapWarnings.join('; ')}</p>
                )}
                {preview.punchWarnings.length > 0 && (
                  <p className="text-destructive">
                    Punches already recorded on: {preview.punchWarnings.join(', ')}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="leave-reason">Reason</Label>
              <Textarea
                id="leave-reason"
                rows={2}
                placeholder="Reason (kept private to you, your direct manager, and HR Leave Managers)"
                {...form.register('reason')}
              />
              {form.formState.errors.reason && (
                <p className="text-xs text-destructive">{form.formState.errors.reason.message}</p>
              )}
            </div>

            {colleaguesQuery.data && colleaguesQuery.data.items.length > 0 && (
              <div className="space-y-1.5">
                <Label>Optional Suggested Covering Colleague</Label>
                <Select
                  value={form.watch('coveringUserId') || 'none'}
                  onValueChange={(v) => form.setValue('coveringUserId', v === 'none' ? '' : v)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {colleaguesQuery.data.items
                      .filter((e) => e.userId && e.userId !== meQuery.data?.id)
                      .map((e) => (
                        <SelectItem key={e.userId!} value={e.userId!}>
                          {e.fullName} ({e.employeeCode})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="leave-file">
                Optional Supporting Attachment (PDF, JPG, PNG, WebP · max 10 MB)
              </Label>
              <Input
                id="leave-file"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.webp"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setApplyOpen(false)}>
                Close
              </Button>
              <Button type="submit" disabled={submitMutation.isPending}>
                {submitMutation.isPending ? 'Submitting...' : 'Submit Leave Request'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Post-Submit Attachment Upload Dialog */}
      <Dialog open={Boolean(attachTargetId)} onOpenChange={(o) => !o && setAttachTargetId(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Upload Supporting Document</DialogTitle>
            <DialogDescription>
              Attach a medical certificate or supporting proof (PDF, JPEG, PNG, or WebP).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp"
              onChange={(e) => setAttachFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAttachTargetId(null)}>
              Cancel
            </Button>
            <Button
              disabled={!attachFile || uploadAttachMutation.isPending}
              onClick={() => uploadAttachMutation.mutate()}
            >
              <Paperclip className="mr-1.5 size-3.5" />
              {uploadAttachMutation.isPending ? 'Uploading...' : 'Upload Document'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Balance Ledger Dialog */}
      <Dialog open={Boolean(ledgerBalance)} onOpenChange={(o) => !o && setLedgerBalance(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {ledgerBalance?.leaveTypeName} Ledger ({ledgerBalance?.leaveYear})
            </DialogTitle>
            <DialogDescription>
              Append-only movement history. Current available: {ledgerBalance?.availableDays} day(s).
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 overflow-y-auto">
            {ledgerQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : !ledgerQuery.data || ledgerQuery.data.items.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No ledger transactions recorded yet.
              </p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-1.5 pr-2 font-medium">Type</th>
                    <th className="py-1.5 pr-2 font-medium">Reason</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Delta</th>
                    <th className="py-1.5 text-right font-medium">Posted Bal</th>
                  </tr>
                </thead>
                <tbody>
                  {ledgerQuery.data.items.map((item) => (
                    <tr key={item.id} className="border-b last:border-b-0">
                      <td className="py-2 pr-2 font-medium">
                        {LEDGER_ENTRY_LABELS[item.entryType]}
                      </td>
                      <td className="py-2 pr-2 text-muted-foreground">{item.reason}</td>
                      <td className="py-2 pr-2 text-right font-mono">
                        {Number(item.daysDelta) > 0 ? `+${item.daysDelta}` : item.daysDelta}
                      </td>
                      <td className="py-2 text-right font-mono">{item.balanceAfter}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Private Attachment Viewer */}
      {previewAttachment && (
        <UploadedFilePreviewDialog
          open={Boolean(previewAttachment)}
          onOpenChange={(o) => !o && setPreviewAttachment(null)}
          title={previewAttachment.name}
          src={leaveRequestAttachmentUrl(previewAttachment.id, true)}
          mimeType={previewAttachment.mimeType ?? undefined}
          downloadHref={leaveRequestAttachmentUrl(previewAttachment.id, false)}
        />
      )}
    </div>
  );
}
