import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarDays,
  Check,
  Download,
  Eye,
  History,
  Lock,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorCode, getApiErrorMessage } from '@/api/client';
import { exportDataExchange, getDataExchangeErrorMessage } from '@/api/dataExchange';
import { hrEmployeesQuery } from '@/api/hr';
import {
  adjustLeaveBalance,
  carryForwardLeaveBalances,
  decideLeaveRequest,
  extractLeaveConflictDetails,
  hrLeaveBalanceLedgerQuery,
  hrLeaveBalancesQuery,
  hrLeaveCalendarQuery,
  hrLeaveRequestsQuery,
  hrLeaveTypesQuery,
  initializeLeaveYear,
  LEAVE_STATUS_META,
  LEDGER_ENTRY_LABELS,
  leaveRequestAttachmentUrl,
  revokeLeaveRequest,
  type HrLeaveBalanceDto,
  type HrLeaveRequestDto,
  type HrLeaveRequestStatus,
  type LeaveHandoverConflictDetails,
} from '@/api/hrLeaves';
import { DataExchangeToolbar } from '@/components/data-exchange/DataExchangeToolbar';
import { UploadedFilePreviewDialog } from '@/components/ImagePreview';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

const MONTHS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

function getIstYearMonth(): { year: number; month: number } {
  const ist = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());
  const [y, m] = ist.split('-').map(Number);
  return { year: y!, month: m! };
}

export function LeaveManagementPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const meQuery = useQuery(currentUserQuery);
  const perms = meQuery.data?.permissions ?? [];
  const isAdmin = perms.includes('system.access.all');
  const canManage = isAdmin || perms.includes('hr.leave.manage');
  const canApprove = canManage || perms.includes('hr.leave.approve');
  const canReadAll = canManage || perms.includes('hr.leave.read');
  const canExport = isAdmin || perms.includes('hr.leave.export');

  const initialPeriod = getIstYearMonth();
  const initialStatus =
    (searchParams.get('status') as HrLeaveRequestStatus | 'all' | null) ?? 'pending';

  const [activeTab, setActiveTab] = useState<'requests' | 'calendar' | 'balances'>('requests');
  const [year, setYear] = useState<number>(initialPeriod.year);
  const [month, setMonth] = useState<number>(initialPeriod.month);
  const [statusFilter, setStatusFilter] = useState<HrLeaveRequestStatus | 'all'>(initialStatus);
  const [scopeFilter, setScopeFilter] = useState<'team' | 'all'>(canReadAll ? 'all' : 'team');
  const [search, setSearch] = useState('');

  // Dialog states
  const [initOpen, setInitOpen] = useState(false);
  const [initProRata, setInitProRata] = useState(true);
  const [cfOpen, setCfOpen] = useState(false);
  const [cfBlockDetails, setCfBlockDetails] = useState<{
    totalPendingCount?: number;
    pendingRequestNumbers?: string[];
  } | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<{
    employeeId: string;
    leaveTypeId: string;
    label: string;
  } | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('1.0');
  const [adjustReason, setAdjustReason] = useState('');

  const [rejectTarget, setRejectTarget] = useState<HrLeaveRequestDto | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<HrLeaveRequestDto | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const [handoverPrompt, setHandoverPrompt] = useState<{
    request: HrLeaveRequestDto;
    conflict: LeaveHandoverConflictDetails;
  } | null>(null);
  const [coveringUserId, setCoveringUserId] = useState('');
  const [handoverReason, setHandoverReason] = useState('');

  const [ledgerBalance, setLedgerBalance] = useState<HrLeaveBalanceDto | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<{
    id: string;
    name: string;
    mimeType: string | null;
  } | null>(null);

  const effectiveScope: 'team' | 'all' = canReadAll ? scopeFilter : 'team';

  const requestsQuery = useQuery(
    hrLeaveRequestsQuery({
      status: statusFilter,
      scope: effectiveScope,
      year,
      limit: 50,
      offset: 0,
    }),
  );

  const calendarQuery = useQuery({
    ...hrLeaveCalendarQuery({
      year,
      month,
      scope: effectiveScope,
    }),
    enabled: activeTab === 'calendar',
  });

  const balancesQuery = useQuery({
    ...hrLeaveBalancesQuery({
      year,
      search: search.trim() || undefined,
      scope: effectiveScope,
    }),
    enabled: activeTab === 'balances',
  });

  const typesQuery = useQuery(hrLeaveTypesQuery(false));
  const employeesQuery = useQuery({
    ...hrEmployeesQuery({ employmentStatus: 'active', pageSize: 100 }),
    enabled: Boolean(adjustTarget) || Boolean(handoverPrompt),
  });
  const ledgerQuery = useQuery(hrLeaveBalanceLedgerQuery(ledgerBalance?.id ?? null));

  const invalidateLeaves = async () => {
    await queryClient.invalidateQueries({ queryKey: ['hr', 'leaves'] });
    await queryClient.invalidateQueries({ queryKey: ['platform', 'approvals'] });
  };

  const approveMutation = useMutation({
    mutationFn: ({
      req,
      handover,
    }: {
      req: HrLeaveRequestDto;
      handover?: { coveringEmployeeId: string; leaveReason: string };
    }) =>
      decideLeaveRequest(req.id, {
        decision: 'approved',
        expectedVersion: req.rowVersion,
        ...(handover
          ? {
              handover: {
                coveringEmployeeId: handover.coveringEmployeeId,
                leaveReason: handover.leaveReason,
                reassignLeads: true,
                reassignReminders: true,
                reassignDesignHeadJobs: true,
                reassignDesignEngineerJobs: true,
                reassignBoqReviews: true,
                reassignAmc: true,
              },
            }
          : {}),
      }),
    onSuccess: async (updated) => {
      toast.success(`Leave ${updated.requestNumber} approved.`);
      setHandoverPrompt(null);
      setCoveringUserId('');
      setHandoverReason('');
      await invalidateLeaves();
    },
    onError: (err, vars) => {
      if (getApiErrorCode(err) === 'ACTIVE_WORKLOAD_REQUIRES_HANDOVER') {
        const details = extractLeaveConflictDetails<LeaveHandoverConflictDetails>(err);
        if (details) {
          setCoveringUserId(vars.req.coveringUserId ?? '');
          setHandoverReason(`Covering leave ${vars.req.requestNumber}`);
          setHandoverPrompt({ request: vars.req, conflict: details });
          return;
        }
      }
      toast.error(getApiErrorMessage(err, 'Could not approve leave request.'));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: () =>
      decideLeaveRequest(rejectTarget!.id, {
        decision: 'rejected',
        reason: rejectReason.trim(),
        expectedVersion: rejectTarget!.rowVersion,
      }),
    onSuccess: async (updated) => {
      toast.success(`Leave ${updated.requestNumber} rejected.`);
      setRejectTarget(null);
      setRejectReason('');
      await invalidateLeaves();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not reject leave request.'));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: () =>
      revokeLeaveRequest(revokeTarget!.id, {
        revokeReason: revokeReason.trim(),
        expectedVersion: revokeTarget!.rowVersion,
      }),
    onSuccess: async (updated) => {
      toast.success(`Leave ${updated.requestNumber} revoked and balance refunded.`);
      setRevokeTarget(null);
      setRevokeReason('');
      await invalidateLeaves();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not revoke leave request.'));
    },
  });

  const initMutation = useMutation({
    mutationFn: () => initializeLeaveYear({ leaveYear: year, proRataForMidYearJoiners: initProRata }),
    onSuccess: async (res) => {
      toast.success(
        `Initialized ${res.leaveYear}: ${res.balancesEnsured} balances checked, ${res.ledgerEntriesWritten} annual grants posted.`,
      );
      setInitOpen(false);
      await invalidateLeaves();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not initialize year balances.'));
    },
  });

  const carryForwardMutation = useMutation({
    mutationFn: () => carryForwardLeaveBalances({ fromYear: year - 1, toYear: year }),
    onSuccess: async (res) => {
      toast.success(
        `Carried forward ${res.fromYear} → ${res.toYear}: ${res.ledgerEntriesWritten} balances updated.`,
      );
      setCfOpen(false);
      setCfBlockDetails(null);
      await invalidateLeaves();
    },
    onError: (err) => {
      if (getApiErrorCode(err) === 'PENDING_LEAVE_REQUESTS_EXIST') {
        const details = extractLeaveConflictDetails<{
          totalPendingCount?: number;
          pendingRequestNumbers?: string[];
        }>(err);
        setCfBlockDetails(details);
        return;
      }
      toast.error(getApiErrorMessage(err, 'Could not run carry-forward.'));
    },
  });

  const adjustMutation = useMutation({
    mutationFn: () =>
      adjustLeaveBalance({
        employeeId: adjustTarget!.employeeId,
        leaveTypeId: adjustTarget!.leaveTypeId,
        leaveYear: year,
        daysDelta: adjustDelta,
        reason: adjustReason.trim(),
      }),
    onSuccess: async () => {
      toast.success('Leave balance adjusted.');
      setAdjustTarget(null);
      setAdjustReason('');
      await invalidateLeaves();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not adjust leave balance.'));
    },
  });

  const registerExportMutation = useMutation({
    mutationFn: () =>
      exportDataExchange('hr-leave-register', {
        year,
        scope: effectiveScope,
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
      }),
    onError: async (err) => {
      toast.error(await getDataExchangeErrorMessage(err, 'Could not export leave register.'));
    },
  });

  const requests = requestsQuery.data?.items ?? [];
  const calendarItems = calendarQuery.data?.items ?? [];
  const balances = balancesQuery.data?.items ?? [];
  const loginEmployees = (employeesQuery.data?.items ?? []).filter((e) => Boolean(e.userId));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Leave Management &amp; Balances</h1>
          <p className="text-xs text-muted-foreground">
            Approve or revoke leaves, inspect team availability, manage year grants, and export leave registers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-[100px]" aria-label="Year filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[initialPeriod.year - 1, initialPeriod.year, initialPeriod.year + 1].map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {canReadAll && (
            <Select
              value={scopeFilter}
              onValueChange={(v) => setScopeFilter(v as 'team' | 'all')}
            >
              <SelectTrigger className="w-[140px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Company-Wide</SelectItem>
                <SelectItem value="team">My Direct Team</SelectItem>
              </SelectContent>
            </Select>
          )}

          {canExport && (
            <Button
              variant="outline"
              size="sm"
              disabled={registerExportMutation.isPending}
              onClick={() => registerExportMutation.mutate()}
            >
              <Download className="mr-1.5 size-3.5" />
              Export Register (.xlsx)
            </Button>
          )}

          {canManage && (
            <>
              <DataExchangeToolbar
                module="hr-leave-balances"
                currentFilters={{ year }}
                queryKeysToInvalidate={[['hr', 'leaves']]}
              />
              <Button variant="outline" size="sm" onClick={() => setInitOpen(true)}>
                <Plus className="mr-1.5 size-3.5" />
                Initialize Year
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setCfBlockDetails(null);
                  setCfOpen(true);
                }}
              >
                <ArrowRightLeft className="mr-1.5 size-3.5" />
                Carry Forward
              </Button>
            </>
          )}
        </div>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as 'requests' | 'calendar' | 'balances')}
      >
        <TabsList>
          <TabsTrigger value="requests">Leave Requests</TabsTrigger>
          <TabsTrigger value="calendar">Team Calendar</TabsTrigger>
          <TabsTrigger value="balances">Employee Balances</TabsTrigger>
        </TabsList>

        <TabsContent value="requests" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['pending', 'approved', 'rejected', 'revoked', 'cancelled', 'all'] as const).map(
              (st) => (
                <Button
                  key={st}
                  size="sm"
                  variant={statusFilter === st ? 'default' : 'outline'}
                  className="h-7 text-xs capitalize"
                  onClick={() => {
                    setStatusFilter(st);
                    setSearchParams(st === 'all' ? {} : { status: st });
                  }}
                >
                  {st}
                </Button>
              ),
            )}
          </div>

          <Card>
            <CardContent className="pt-6">
              {requestsQuery.isLoading ? (
                <Skeleton className="h-44 w-full" />
              ) : requestsQuery.isError ? (
                <Alert variant="destructive">
                  <AlertDescription>{getApiErrorMessage(requestsQuery.error)}</AlertDescription>
                </Alert>
              ) : requests.length === 0 ? (
                <p className="py-10 text-center text-xs text-muted-foreground">
                  No {statusFilter === 'all' ? '' : statusFilter} leave requests matched.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Request #</th>
                        <th className="py-2 pr-3 font-medium">Employee</th>
                        <th className="py-2 pr-3 font-medium">Leave Type &amp; Dates</th>
                        <th className="py-2 pr-3 font-medium">Days</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 pr-3 font-medium">Doc</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {requests.map((r) => {
                        const meta = LEAVE_STATUS_META[r.status];
                        const isOwn =
                          r.employeeUserId === meQuery.data?.id ||
                          r.requestedByUserId === meQuery.data?.id;
                        const canDecideRow = canApprove && (!isOwn || isAdmin);
                        return (
                          <tr key={r.id} className="border-b last:border-b-0">
                            <td className="py-2.5 pr-3 font-mono font-semibold">{r.requestNumber}</td>
                            <td className="py-2.5 pr-3">
                              <div className="font-medium">{r.employeeName}</div>
                              <div className="font-mono text-[11px] text-muted-foreground">
                                {r.employeeCode}
                                {r.departmentName ? ` · ${r.departmentName}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3">
                              <div>
                                <Badge variant="outline" className="mr-1.5 font-mono text-[10px]">
                                  {r.leaveTypeCode}
                                </Badge>
                                <span className="font-mono">
                                  {r.startDate === r.endDate
                                    ? r.startDate
                                    : `${r.startDate} → ${r.endDate}`}
                                </span>
                              </div>
                              {r.reason && (
                                <p className="mt-0.5 max-w-xs truncate text-[11px] text-muted-foreground">
                                  {r.reason}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 font-mono">{r.totalDays}d</td>
                            <td className="py-2.5 pr-3">
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                              {(r.decisionReason || r.revokeReason) && (
                                <p className="mt-0.5 max-w-[160px] truncate text-[10px] text-muted-foreground">
                                  {r.revokeReason ?? r.decisionReason}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              {r.hasAttachment ? (
                                canManage || isOwn ? (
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
                                ) : (
                                  <Badge variant="outline" className="gap-1 text-[10px]">
                                    <Lock className="size-2.5" />
                                    Attached
                                  </Badge>
                                )
                              ) : r.requiresDocument ? (
                                <Badge variant="destructive" className="text-[10px]">
                                  Missing Doc
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="py-2.5 text-right">
                              <div className="flex justify-end gap-1">
                                {r.status === 'pending' && canDecideRow && (
                                  <>
                                    <Button
                                      size="sm"
                                      className="h-7 px-2 text-xs"
                                      disabled={approveMutation.isPending}
                                      onClick={() => approveMutation.mutate({ req: r })}
                                    >
                                      <Check className="mr-1 size-3" />
                                      Approve
                                    </Button>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                                      onClick={() => {
                                        setRejectTarget(r);
                                        setRejectReason('');
                                      }}
                                    >
                                      <X className="mr-1 size-3" />
                                      Reject
                                    </Button>
                                  </>
                                )}
                                {r.status === 'approved' && canDecideRow && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                                    onClick={() => {
                                      setRevokeTarget(r);
                                      setRevokeReason('');
                                    }}
                                  >
                                    <Undo2 className="mr-1 size-3" />
                                    Revoke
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
        </TabsContent>

        <TabsContent value="calendar" className="mt-4 space-y-4">
          <div className="flex items-center gap-2">
            <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
              <SelectTrigger className="w-[140px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTHS.map((m) => (
                  <SelectItem key={m.value} value={String(m.value)}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarDays className="size-4 text-primary" />
                Leave Calendar ({MONTHS.find((m) => m.value === month)?.label} {year})
              </CardTitle>
              <CardDescription>
                Shows approved and pending absences. Leave categories remain masked unless company read access is held.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {calendarQuery.isLoading ? (
                <Skeleton className="h-36 w-full" />
              ) : calendarItems.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No scheduled or pending leaves in this month.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Date</th>
                        <th className="py-2 pr-3 font-medium">Employee</th>
                        <th className="py-2 pr-3 font-medium">Session</th>
                        <th className="py-2 pr-3 font-medium">Leave</th>
                        <th className="py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {calendarItems.map((c, idx) => (
                        <tr key={`${c.employeeId}-${c.leaveDate}-${c.session}-${idx}`} className="border-b last:border-b-0">
                          <td className="py-2 pr-3 font-mono">{c.leaveDate}</td>
                          <td className="py-2 pr-3">
                            <span className="font-medium">{c.employeeName}</span>{' '}
                            <span className="font-mono text-[11px] text-muted-foreground">
                              ({c.employeeCode})
                            </span>
                          </td>
                          <td className="py-2 pr-3 capitalize">{c.session.replace('_', ' ')}</td>
                          <td className="py-2 pr-3">
                            {c.leaveTypeCode ? (
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {c.leaveTypeCode}
                              </Badge>
                            ) : (
                              <span className="text-muted-foreground">{c.label}</span>
                            )}
                          </td>
                          <td className="py-2">
                            <Badge variant={LEAVE_STATUS_META[c.status].variant}>
                              {LEAVE_STATUS_META[c.status].label}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="balances" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input
              className="max-w-xs"
              placeholder="Search employee code or name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {canManage && typesQuery.data && employeesQuery.data && (
              <span className="text-[11px] text-muted-foreground">
                Use Row Adjust or Excel Balances import to grant Comp-Offs or corrections.
              </span>
            )}
          </div>

          <Card>
            <CardContent className="pt-6">
              {balancesQuery.isLoading ? (
                <Skeleton className="h-44 w-full" />
              ) : balances.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No leave balances found for {year}. Run Initialize Year to populate annual quotas.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Employee</th>
                        <th className="py-2 pr-3 font-medium">Type</th>
                        <th className="py-2 pr-2 text-right font-medium">Open</th>
                        <th className="py-2 pr-2 text-right font-medium">Grant</th>
                        <th className="py-2 pr-2 text-right font-medium">CF</th>
                        <th className="py-2 pr-2 text-right font-medium">Adj</th>
                        <th className="py-2 pr-2 text-right font-medium">Used</th>
                        <th className="py-2 pr-2 text-right font-medium">Pend</th>
                        <th className="py-2 pr-3 text-right font-medium">Available</th>
                        <th className="py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {balances.map((b) => (
                        <tr key={b.id} className="border-b last:border-b-0">
                          <td className="py-2 pr-3">
                            <span className="font-medium">{b.employeeName}</span>
                            <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">
                              {b.employeeCode}
                            </span>
                          </td>
                          <td className="py-2 pr-3">
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {b.leaveTypeCode}
                            </Badge>
                          </td>
                          <td className="py-2 pr-2 text-right font-mono">{b.openingDays}</td>
                          <td className="py-2 pr-2 text-right font-mono">{b.accruedDays}</td>
                          <td className="py-2 pr-2 text-right font-mono">{b.carryForwardDays}</td>
                          <td className="py-2 pr-2 text-right font-mono">{b.adjustedDays}</td>
                          <td className="py-2 pr-2 text-right font-mono">{b.usedDays}</td>
                          <td className="py-2 pr-2 text-right font-mono">{b.pendingDays}</td>
                          <td className="py-2 pr-3 text-right font-mono font-semibold">
                            {b.availableDays}
                          </td>
                          <td className="py-2 text-right">
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => setLedgerBalance(b)}
                              >
                                <History className="mr-1 size-3" />
                                Ledger
                              </Button>
                              {canManage && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => {
                                    setAdjustDelta('1.0');
                                    setAdjustReason('');
                                    setAdjustTarget({
                                      employeeId: b.employeeId,
                                      leaveTypeId: b.leaveTypeId,
                                      label: `${b.employeeName} (${b.leaveTypeCode})`,
                                    });
                                  }}
                                >
                                  <SlidersHorizontal className="mr-1 size-3" />
                                  Adjust
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Initialize Year Dialog */}
      <Dialog open={initOpen} onOpenChange={setInitOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Initialize Leave Year {year}</DialogTitle>
            <DialogDescription>
              Ensures balance rows exist for all active employees and posts idempotent annual grants where quota &gt; 0.
            </DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={initProRata}
              onCheckedChange={(v) => setInitProRata(Boolean(v))}
            />
            Apply 15th-cutoff pro-rata quota for mid-year joiners
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInitOpen(false)}>
              Cancel
            </Button>
            <Button disabled={initMutation.isPending} onClick={() => initMutation.mutate()}>
              <RefreshCw className="mr-1.5 size-3.5" />
              {initMutation.isPending ? 'Running...' : `Initialize ${year}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Carry Forward Dialog */}
      <Dialog open={cfOpen} onOpenChange={setCfOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Carry Forward {year - 1} → {year}</DialogTitle>
            <DialogDescription>
              Transfers positive remaining posted balances up to each policy&apos;s max carry-forward cap.
            </DialogDescription>
          </DialogHeader>
          {cfBlockDetails && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle>Pending Requests Block Carry-Forward</AlertTitle>
              <AlertDescription className="text-xs">
                {cfBlockDetails.totalPendingCount} pending leave request(s) remain in {year - 1}:{' '}
                {(cfBlockDetails.pendingRequestNumbers ?? []).join(', ')}. Approve, reject, or cancel them first.
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCfOpen(false)}>
              Close
            </Button>
            <Button
              disabled={carryForwardMutation.isPending}
              onClick={() => carryForwardMutation.mutate()}
            >
              {carryForwardMutation.isPending ? 'Processing...' : `Carry Forward to ${year}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manual Adjust Dialog */}
      <Dialog open={Boolean(adjustTarget)} onOpenChange={(o) => !o && setAdjustTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Adjust Leave Balance — {year}</DialogTitle>
            <DialogDescription>{adjustTarget?.label}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="adj-delta">Delta Days (0.5 step, e.g. 1.0 or -0.5)</Label>
              <Input
                id="adj-delta"
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adj-reason">Reason</Label>
              <Textarea
                id="adj-reason"
                rows={2}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="Compensatory off credit / manual correction"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjustTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={adjustMutation.isPending || adjustReason.trim().length < 3}
              onClick={() => adjustMutation.mutate()}
            >
              {adjustMutation.isPending ? 'Saving...' : 'Post Adjustment'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Dialog */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject {rejectTarget?.requestNumber}</DialogTitle>
            <DialogDescription>
              Reserved pending days for {rejectTarget?.employeeName} will be released immediately.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="rej-reason">Rejection Reason</Label>
            <Textarea
              id="rej-reason"
              rows={2}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Provide reason (min 3 characters)"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={rejectMutation.isPending || rejectReason.trim().length < 3}
              onClick={() => rejectMutation.mutate()}
            >
              {rejectMutation.isPending ? 'Rejecting...' : 'Confirm Reject'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke Dialog */}
      <Dialog open={Boolean(revokeTarget)} onOpenChange={(o) => !o && setRevokeTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Revoke Approved Leave {revokeTarget?.requestNumber}</DialogTitle>
            <DialogDescription>
              Refunds {revokeTarget?.totalDays} used day(s) and recalculates past/today attendance automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="rev-reason">Revoke Reason</Label>
            <Textarea
              id="rev-reason"
              rows={2}
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Explain why approved leave is being revoked (min 5 characters)"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)}>
              Close
            </Button>
            <Button
              variant="destructive"
              disabled={revokeMutation.isPending || revokeReason.trim().length < 5}
              onClick={() => revokeMutation.mutate()}
            >
              {revokeMutation.isPending ? 'Revoking...' : 'Confirm Revoke'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Atomic Workload Handover Dialog */}
      <Dialog open={Boolean(handoverPrompt)} onOpenChange={(o) => !o && setHandoverPrompt(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Active ERP Workload Requires Handover</DialogTitle>
            <DialogDescription>
              {handoverPrompt?.request.employeeName} has active assignments starting within 3 days. Choose a covering colleague to reassign workload atomically upon approval.
            </DialogDescription>
          </DialogHeader>
          {handoverPrompt && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2 rounded-md border bg-muted/40 p-2.5 font-mono">
                <span>Leads: {handoverPrompt.conflict.counts.leads}</span>
                <span>Reminders: {handoverPrompt.conflict.counts.reminders}</span>
                <span>BOQ Reviews: {handoverPrompt.conflict.counts.boqReviews}</span>
                <span>Design Head: {handoverPrompt.conflict.counts.designHeadJobs}</span>
                <span>Designer: {handoverPrompt.conflict.counts.designEngineerJobs}</span>
                <span>
                  AMC Items:{' '}
                  {handoverPrompt.conflict.counts.amcContractsManaged +
                    handoverPrompt.conflict.counts.amcContractsDefaultTech +
                    handoverPrompt.conflict.counts.amcVisits +
                    handoverPrompt.conflict.counts.amcTickets}
                </span>
              </div>
              <div className="space-y-1.5">
                <Label>Covering Colleague</Label>
                <Select value={coveringUserId} onValueChange={setCoveringUserId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose covering user" />
                  </SelectTrigger>
                  <SelectContent>
                    {loginEmployees
                      .filter((e) => e.userId && e.userId !== handoverPrompt.request.employeeUserId)
                      .map((e) => (
                        <SelectItem key={e.userId!} value={e.userId!}>
                          {e.fullName} ({e.employeeCode})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ho-reason">Handover Note</Label>
                <Input
                  id="ho-reason"
                  value={handoverReason}
                  onChange={(e) => setHandoverReason(e.target.value)}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setHandoverPrompt(null)}>
              Cancel
            </Button>
            <Button
              disabled={
                !coveringUserId ||
                handoverReason.trim().length < 3 ||
                approveMutation.isPending
              }
              onClick={() =>
                handoverPrompt &&
                approveMutation.mutate({
                  req: handoverPrompt.request,
                  handover: {
                    coveringEmployeeId: coveringUserId,
                    leaveReason: handoverReason.trim(),
                  },
                })
              }
            >
              {approveMutation.isPending
                ? 'Approving...'
                : 'Reassign Workload & Approve'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Balance Ledger Dialog */}
      <Dialog open={Boolean(ledgerBalance)} onOpenChange={(o) => !o && setLedgerBalance(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {ledgerBalance?.employeeName} — {ledgerBalance?.leaveTypeName} Ledger ({year})
            </DialogTitle>
            <DialogDescription>
              Available: {ledgerBalance?.availableDays} day(s)
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 overflow-y-auto">
            {ledgerQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : !ledgerQuery.data || ledgerQuery.data.items.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">No entries yet.</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-1.5 pr-2 font-medium">Entry</th>
                    <th className="py-1.5 pr-2 font-medium">Reason</th>
                    <th className="py-1.5 pr-2 text-right font-medium">Delta</th>
                    <th className="py-1.5 text-right font-medium">Posted</th>
                  </tr>
                </thead>
                <tbody>
                  {ledgerQuery.data.items.map((item) => (
                    <tr key={item.id} className="border-b last:border-b-0">
                      <td className="py-2 pr-2 font-medium">
                        {LEDGER_ENTRY_LABELS[item.entryType]}
                      </td>
                      <td className="py-2 pr-2 text-muted-foreground">{item.reason}</td>
                      <td className="py-2 pr-2 text-right font-mono">{item.daysDelta}</td>
                      <td className="py-2 text-right font-mono">{item.balanceAfter}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Attachment Viewer */}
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
