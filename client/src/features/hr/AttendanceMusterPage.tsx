import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Lock, Plus, RefreshCw, Unlock, CalendarCheck2, Download, LoaderCircle } from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorCode, getApiErrorMessage } from '@/api/client';
import { hrMastersLookupsQuery } from '@/api/hr';
import {
  ATTENDANCE_STATUS_META,
  exportAttendanceMusterWorkbook,
  formatMinutesHm,
  hrAttendanceMusterQuery,
  lockAttendanceMonth,
  recalculateAttendanceMonth,
  recordManualPunch,
  unlockAttendanceMonth,
  type HrAttendanceDirection,
  type HrDailyAttendanceStatus,
} from '@/api/hrAttendance';
import { DataExchangeToolbar } from '@/components/data-exchange/DataExchangeToolbar';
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
import { Textarea } from '@/components/ui/textarea';
import { AttendanceDayDetailSheet } from './AttendanceDayDetailSheet';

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

const LEGEND_STATUSES: HrDailyAttendanceStatus[] = [
  'present',
  'half_day',
  'absent',
  'in_progress',
  'on_leave',
  'holiday',
  'week_off',
  'on_duty',
  'missed_punch',
];

const manualPunchSchema = z.object({
  employeeId: z.string().min(1, 'Select an employee.'),
  punchedDateTime: z.string().min(16, 'Select punch date and time.'),
  direction: z.enum(['auto', 'in', 'out']),
  deviceLabel: z.string().max(80).optional(),
  notes: z.string().max(500).optional(),
});

type ManualPunchFormValues = z.infer<typeof manualPunchSchema>;

const unlockMonthSchema = z.object({
  reason: z.string().trim().min(5, 'Enter an unlock reason (min 5 characters).'),
});

type UnlockMonthFormValues = z.infer<typeof unlockMonthSchema>;

function getCurrentIstPeriod(): { year: number; month: number; todayIst: string } {
  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [y, m] = todayIst.split('-').map((n) => Number(n));
  return {
    year: y || new Date().getFullYear(),
    month: m || new Date().getMonth() + 1,
    todayIst,
  };
}

function getDefaultIstDateTimeLocal(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const map = new Map(parts.map((p) => [p.type, p.value]));
  return `${map.get('year')}-${map.get('month')}-${map.get('day')}T${map.get('hour')}:${map.get('minute')}`;
}

export function AttendanceMusterPage() {
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const perms = user?.permissions ?? [];
  const hasPerm = (code: string) =>
    perms.includes('system.access.all') || perms.includes(code);

  const canReadAll = hasPerm('hr.attendance.read');
  const canReadTeam = hasPerm('hr.attendance.team.read');
  const canManage = hasPerm('hr.attendance.manage');
  const canLock = hasPerm('hr.attendance.lock');
  const canUnlock = hasPerm('hr.attendance.unlock');
  const canExport = hasPerm('hr.attendance.export');

  const currentIst = useMemo(() => getCurrentIstPeriod(), []);
  const [year, setYear] = useState<number>(currentIst.year);
  const [month, setMonth] = useState<number>(currentIst.month);
  const [branchId, setBranchId] = useState<string>('all');
  const [departmentId, setDepartmentId] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [scope, setScope] = useState<'all' | 'team'>(canReadAll ? 'all' : 'team');

  const [selectedCell, setSelectedCell] = useState<{
    employeeId: string;
    date: string;
  } | null>(null);
  const [manualPunchOpen, setManualPunchOpen] = useState(false);
  const [manualPunchError, setManualPunchError] = useState<string | null>(null);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [pendingLockBlock, setPendingLockBlock] = useState<{
    message: string;
    totalPendingCount: number;
    pendingRequestNumbers: string[];
  } | null>(null);

  const lookupsQuery = useQuery(hrMastersLookupsQuery());
  const musterFilters = useMemo(
    () => ({
      year,
      month,
      branchId: branchId === 'all' ? undefined : branchId,
      departmentId: departmentId === 'all' ? undefined : departmentId,
      search: search.trim() ? search.trim() : undefined,
      scope: canReadAll ? scope : 'team',
    }),
    [year, month, branchId, departmentId, search, scope, canReadAll],
  );
  const musterQuery = useQuery(hrAttendanceMusterQuery(musterFilters));

  const manualPunchForm = useForm<ManualPunchFormValues>({
    resolver: zodResolver(manualPunchSchema),
    defaultValues: {
      employeeId: '',
      punchedDateTime: getDefaultIstDateTimeLocal(),
      direction: 'auto',
      deviceLabel: 'HR Desk',
      notes: '',
    },
  });

  const unlockForm = useForm<UnlockMonthFormValues>({
    resolver: zodResolver(unlockMonthSchema),
    defaultValues: { reason: '' },
  });

  const exportMutation = useMutation({
    mutationFn: () => exportAttendanceMusterWorkbook(musterFilters),
    onSuccess: () => {
      toast.success('Attendance muster workbook downloaded.');
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to export muster workbook.'));
    },
  });

  const recalcMutation = useMutation({
    mutationFn: () => recalculateAttendanceMonth({ year, month }),
    onSuccess: (res) => {
      toast.success(
        `Recalculated ${res.employeesProcessed} employee(s) (${res.daysUpserted} day records updated).`,
      );
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to recalculate attendance.'));
    },
  });

  const lockMutation = useMutation({
    mutationFn: () => lockAttendanceMonth(year, month),
    onSuccess: () => {
      setPendingLockBlock(null);
      toast.success(
        `Locked attendance for ${MONTHS.find((m) => m.value === month)?.label ?? month} ${year}.`,
      );
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    },
    onError: (err) => {
      const code = getApiErrorCode(err);
      const rawErr = (err as { response?: { data?: { error?: { details?: unknown } } } })?.response
        ?.data?.error;
      if (code === 'PENDING_REGULARIZATIONS_EXIST' && rawErr?.details) {
        const details = rawErr.details as {
          totalPendingCount?: number;
          pendingRequestNumbers?: string[];
        };
        setPendingLockBlock({
          message: getApiErrorMessage(err, 'Pending regularizations must be resolved first.'),
          totalPendingCount: details.totalPendingCount ?? 0,
          pendingRequestNumbers: details.pendingRequestNumbers ?? [],
        });
        return;
      }
      toast.error(getApiErrorMessage(err, 'Unable to lock month.'));
    },
  });

  const unlockMutation = useMutation({
    mutationFn: (values: UnlockMonthFormValues) =>
      unlockAttendanceMonth(year, month, values.reason.trim()),
    onSuccess: () => {
      setUnlockError(null);
      setUnlockOpen(false);
      unlockForm.reset({ reason: '' });
      toast.success('Attendance month unlocked.');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    },
    onError: (err) => {
      setUnlockError(getApiErrorMessage(err, 'Unable to unlock month.'));
    },
  });

  const manualPunchMutation = useMutation({
    mutationFn: (values: ManualPunchFormValues) =>
      recordManualPunch({
        employeeId: values.employeeId,
        punchedAt: `${values.punchedDateTime}:00+05:30`,
        direction: values.direction as HrAttendanceDirection,
        deviceLabel: values.deviceLabel?.trim() || undefined,
        notes: values.notes?.trim() || undefined,
      }),
    onSuccess: () => {
      setManualPunchError(null);
      setManualPunchOpen(false);
      manualPunchForm.reset({
        employeeId: '',
        punchedDateTime: getDefaultIstDateTimeLocal(),
        direction: 'auto',
        deviceLabel: 'HR Desk',
        notes: '',
      });
      toast.success('Manual punch recorded and daily attendance updated.');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'attendance'] });
    },
    onError: (err) => {
      setManualPunchError(getApiErrorMessage(err, 'Failed to record manual punch.'));
    },
  });

  const muster = musterQuery.data;
  const isLocked = muster?.monthLock.status === 'locked';
  const yearOptions = [
    currentIst.year - 2,
    currentIst.year - 1,
    currentIst.year,
    currentIst.year + 1,
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight flex items-center gap-2">
            <CalendarCheck2 className="size-5 text-primary" />
            Attendance &amp; Monthly Muster
          </h1>
          <p className="text-sm text-muted-foreground">
            Track daily biometric, field check-in, and manual punches across company employees (IST).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DataExchangeToolbar
            module="hr-attendance-punches"
            currentFilters={musterFilters}
            queryKeysToInvalidate={[['hr', 'attendance']]}
          />

          {canExport && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => exportMutation.mutate()}
              disabled={exportMutation.isPending}
            >
              {exportMutation.isPending ? (
                <LoaderCircle className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <Download className="mr-1.5 size-3.5" />
              )}
              Export Muster (.xlsx)
            </Button>
          )}

          {canManage && (
            <Button
              variant="outline"
              size="sm"
              disabled={isLocked}
              onClick={() => {
                setManualPunchError(null);
                manualPunchForm.setValue('punchedDateTime', getDefaultIstDateTimeLocal());
                setManualPunchOpen(true);
              }}
            >
              <Plus className="mr-1.5 size-3.5" />
              Record Manual Punch
            </Button>
          )}

          {canManage && (
            <Button
              variant="outline"
              size="sm"
              disabled={isLocked || recalcMutation.isPending}
              onClick={() => recalcMutation.mutate()}
            >
              <RefreshCw
                className={`mr-1.5 size-3.5 ${recalcMutation.isPending ? 'animate-spin' : ''}`}
              />
              Recalculate Month
            </Button>
          )}

          {canLock && !isLocked && (
            <Button
              size="sm"
              disabled={lockMutation.isPending}
              onClick={() => {
                setPendingLockBlock(null);
                lockMutation.mutate();
              }}
            >
              <Lock className="mr-1.5 size-3.5" />
              {lockMutation.isPending ? 'Locking...' : 'Lock Month'}
            </Button>
          )}

          {canUnlock && isLocked && (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setUnlockError(null);
                setUnlockOpen(true);
              }}
            >
              <Unlock className="mr-1.5 size-3.5" />
              Unlock Month
            </Button>
          )}
        </div>
      </div>

      {muster && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {isLocked ? (
              <Badge variant="destructive" className="gap-1">
                <Lock className="size-3" />
                Month Locked
              </Badge>
            ) : (
              <Badge variant="secondary">Month Open</Badge>
            )}
            {isLocked && muster.monthLock.lockedByName && (
              <span className="text-muted-foreground">
                Locked by {muster.monthLock.lockedByName}
              </span>
            )}
            {!isLocked && muster.monthLock.unlockReason && (
              <span className="text-muted-foreground">
                Unlocked: {muster.monthLock.unlockReason}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            {muster.pendingRegularizationsCount > 0 && (
              <Link
                to="/hr/attendance/regularizations"
                className="font-medium text-amber-600 dark:text-amber-400 hover:underline"
              >
                {muster.pendingRegularizationsCount} pending regularization(s)
              </Link>
            )}
            <span className="text-muted-foreground">IST Today: {muster.todayIst}</span>
          </div>
        </div>
      )}

      {pendingLockBlock && (
        <Alert variant="destructive">
          <Lock className="size-4" />
          <AlertTitle>Cannot Lock Month — Pending Regularizations</AlertTitle>
          <AlertDescription className="space-y-1">
            <p>{pendingLockBlock.message}</p>
            {pendingLockBlock.pendingRequestNumbers.length > 0 && (
              <p className="font-mono text-xs">
                Pending ({pendingLockBlock.totalPendingCount} total):{' '}
                {pendingLockBlock.pendingRequestNumbers.join(', ')}
                {pendingLockBlock.totalPendingCount > pendingLockBlock.pendingRequestNumbers.length
                  ? ' ...'
                  : ''}
              </p>
            )}
            <p className="text-xs">
              Review them in{' '}
              <Link to="/hr/attendance/regularizations" className="underline font-medium">
                Attendance Regularizations
              </Link>
              .
            </p>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <div>
          <Label className="text-xs text-muted-foreground">Month</Label>
          <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
            <SelectTrigger aria-label="Month">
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

        <div>
          <Label className="text-xs text-muted-foreground">Year</Label>
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger aria-label="Year">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {yearOptions.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div>
          <Label className="text-xs text-muted-foreground">Branch</Label>
          <Select value={branchId} onValueChange={setBranchId}>
            <SelectTrigger aria-label="Branch filter">
              <SelectValue placeholder="All branches" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All branches</SelectItem>
              {(lookupsQuery.data?.branches ?? []).map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div>
          <Label className="text-xs text-muted-foreground">Department</Label>
          <Select value={departmentId} onValueChange={setDepartmentId}>
            <SelectTrigger aria-label="Department filter">
              <SelectValue placeholder="All departments" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              {(lookupsQuery.data?.departments ?? []).map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {canReadAll && canReadTeam && (
          <div>
            <Label className="text-xs text-muted-foreground">Scope</Label>
            <Select value={scope} onValueChange={(v) => setScope(v as 'all' | 'team')}>
              <SelectTrigger aria-label="Attendance scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Company</SelectItem>
                <SelectItem value="team">Direct Reports</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

        <div className={canReadAll && canReadTeam ? '' : 'md:col-span-2'}>
          <Label htmlFor="muster-search" className="text-xs text-muted-foreground">
            Search Employee
          </Label>
          <Input
            id="muster-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Code, name, or biometric ID..."
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {LEGEND_STATUSES.map((statusKey) => {
          const meta = ATTENDANCE_STATUS_META[statusKey];
          return (
            <span
              key={statusKey}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 ${meta.badgeClass}`}
            >
              <span className="font-mono font-semibold">{meta.code}</span>
              <span>{meta.label}</span>
            </span>
          );
        })}
      </div>

      {musterQuery.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : musterQuery.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Failed to load muster</AlertTitle>
          <AlertDescription>
            {getApiErrorMessage(musterQuery.error, 'Could not load monthly attendance muster.')}
          </AlertDescription>
        </Alert>
      ) : !muster || muster.employees.length === 0 ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
          No employees matched the selected filters for this period.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b bg-muted/40">
                <th className="sticky left-0 z-10 min-w-[210px] border-r bg-muted/95 px-3 py-2 text-left font-medium">
                  Employee
                </th>
                {muster.period.dates.map((dateStr) => (
                  <th key={dateStr} className="min-w-[34px] border-r px-1 py-2 text-center font-mono">
                    {dateStr.slice(8, 10)}
                  </th>
                ))}
                <th className="border-r px-2 py-2 text-center">P</th>
                <th className="border-r px-2 py-2 text-center">HD</th>
                <th className="border-r px-2 py-2 text-center">A</th>
                <th className="border-r px-2 py-2 text-center">L</th>
                <th className="border-r px-2 py-2 text-center">OD</th>
                <th className="border-r px-2 py-2 text-center">MP</th>
                <th className="border-r px-2 py-2 text-center">Late</th>
                <th className="border-r px-2 py-2 text-right">Worked</th>
                <th className="px-2 py-2 text-right">OT</th>
              </tr>
            </thead>
            <tbody>
              {muster.employees.map((row) => (
                <tr key={row.employee.id} className="border-b last:border-b-0 hover:bg-muted/20">
                  <td className="sticky left-0 z-10 border-r bg-card px-3 py-1.5">
                    <div className="font-medium leading-tight">{row.employee.fullName}</div>
                    <div className="text-[11px] text-muted-foreground">
                      <span className="font-mono">{row.employee.employeeCode}</span> ·{' '}
                      {row.employee.shiftCode}
                      {row.employee.departmentName ? ` · ${row.employee.departmentName}` : ''}
                    </div>
                  </td>
                  {muster.period.dates.map((dateStr) => {
                    const cell = row.days[dateStr];
                    const status = cell?.status ?? null;
                    const halfLeave = cell?.leaveDayFraction === '0.5';
                    if (!cell || (!status && !halfLeave)) {
                      return (
                        <td
                          key={dateStr}
                          className="border-r px-1 py-1 text-center text-muted-foreground/50"
                        >
                          —
                        </td>
                      );
                    }
                    if (!status && halfLeave) {
                      return (
                        <td key={dateStr} className="border-r p-0.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedCell({ employeeId: row.employee.id, date: dateStr })
                            }
                            aria-label={`${row.employee.fullName} ${dateStr} Planned Half Leave`}
                            title="Approved Half-Day Leave (0.5d)"
                            className="h-7 w-full rounded bg-violet-500/15 px-1 font-mono text-[10px] font-semibold text-violet-700 hover:bg-violet-500/25 dark:text-violet-300"
                          >
                            0.5L
                          </button>
                        </td>
                      );
                    }
                    const meta = ATTENDANCE_STATUS_META[status!];
                    const flagMarker =
                      cell.isManualOverride ||
                      cell.workedOnHoliday ||
                      cell.workedOnWeekOff ||
                      cell.isLate ||
                      (halfLeave && status !== 'on_leave');
                    const displayCode =
                      halfLeave && status !== 'on_leave' ? `${meta.code}+½L` : meta.code;
                    return (
                      <td key={dateStr} className="border-r p-0.5 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedCell({ employeeId: row.employee.id, date: dateStr })
                          }
                          aria-label={`${row.employee.fullName} ${dateStr} ${meta.label}`}
                          title={`${meta.label}${halfLeave ? ' (+0.5d leave)' : ''}${cell.isLate ? ` (Late ${cell.lateMinutes}m)` : ''}${cell.isManualOverride ? ' · Manual override' : ''}`}
                          className={`relative h-7 w-full rounded px-1 font-mono text-[11px] font-semibold transition-colors ${meta.cellClass}`}
                        >
                          {displayCode}
                          {flagMarker && (
                            <span
                              aria-hidden="true"
                              className="absolute right-0.5 top-0.5 size-1 rounded-full bg-current opacity-75"
                            />
                          )}
                        </button>
                      </td>
                    );
                  })}
                  <td className="border-r px-2 py-1 text-center font-mono">
                    {row.summary.presentDays}
                  </td>
                  <td className="border-r px-2 py-1 text-center font-mono">
                    {row.summary.halfDays}
                  </td>
                  <td className="border-r px-2 py-1 text-center font-mono">
                    {row.summary.absentDays}
                  </td>
                  <td className="border-r px-2 py-1 text-center font-mono">
                    {row.summary.onLeaveDays}
                  </td>
                  <td className="border-r px-2 py-1 text-center font-mono">
                    {row.summary.onDutyDays}
                  </td>
                  <td className="border-r px-2 py-1 text-center font-mono">
                    {row.summary.missedPunchDays}
                  </td>
                  <td className="border-r px-2 py-1 text-center font-mono">
                    {row.summary.lateCount}
                  </td>
                  <td className="border-r px-2 py-1 text-right font-mono whitespace-nowrap">
                    {formatMinutesHm(row.summary.totalWorkedMinutes)}
                  </td>
                  <td className="px-2 py-1 text-right font-mono whitespace-nowrap">
                    {formatMinutesHm(row.summary.totalOvertimeMinutes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <AttendanceDayDetailSheet
        employeeId={selectedCell?.employeeId ?? null}
        attendanceDate={selectedCell?.date ?? null}
        open={Boolean(selectedCell)}
        onOpenChange={(open) => {
          if (!open) setSelectedCell(null);
        }}
      />

      {/* Manual Punch Dialog */}
      <Dialog open={manualPunchOpen} onOpenChange={setManualPunchOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Manual HR Punch</DialogTitle>
            <DialogDescription>
              Log a punch on behalf of field or office staff (IST). Non-admins cannot record
              punches for themselves.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={manualPunchForm.handleSubmit((vals) => manualPunchMutation.mutate(vals))}
            className="space-y-3"
          >
            {manualPunchError && (
              <Alert variant="destructive">
                <AlertDescription>{manualPunchError}</AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label>Employee</Label>
              <Select
                value={manualPunchForm.watch('employeeId')}
                onValueChange={(v) => manualPunchForm.setValue('employeeId', v)}
              >
                <SelectTrigger aria-label="Select employee">
                  <SelectValue placeholder="Choose employee" />
                </SelectTrigger>
                <SelectContent>
                  {(muster?.employees ?? []).map((item) => (
                    <SelectItem key={item.employee.id} value={item.employee.id}>
                      {item.employee.employeeCode} — {item.employee.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {manualPunchForm.formState.errors.employeeId && (
                <p className="text-xs text-destructive">
                  {manualPunchForm.formState.errors.employeeId.message}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="manual-punch-datetime">Punch Date &amp; Time (IST)</Label>
                <Input
                  id="manual-punch-datetime"
                  type="datetime-local"
                  {...manualPunchForm.register('punchedDateTime')}
                />
                {manualPunchForm.formState.errors.punchedDateTime && (
                  <p className="text-xs text-destructive">
                    {manualPunchForm.formState.errors.punchedDateTime.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label>Direction</Label>
                <Select
                  value={manualPunchForm.watch('direction')}
                  onValueChange={(v) =>
                    manualPunchForm.setValue('direction', v as 'auto' | 'in' | 'out')
                  }
                >
                  <SelectTrigger aria-label="Punch direction">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Auto</SelectItem>
                    <SelectItem value="in">In</SelectItem>
                    <SelectItem value="out">Out</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="manual-punch-device">Source / Label</Label>
              <Input id="manual-punch-device" {...manualPunchForm.register('deviceLabel')} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="manual-punch-notes">Notes</Label>
              <Textarea
                id="manual-punch-notes"
                rows={2}
                placeholder="Optional reason or reference..."
                {...manualPunchForm.register('notes')}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setManualPunchOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={manualPunchMutation.isPending}>
                {manualPunchMutation.isPending ? 'Saving...' : 'Save Punch'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Unlock Month Dialog */}
      <Dialog open={unlockOpen} onOpenChange={setUnlockOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unlock Attendance Month</DialogTitle>
            <DialogDescription>
              Reopening {MONTHS.find((m) => m.value === month)?.label} {year} allows attendance
              changes and recalculations. Provide an audit reason.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={unlockForm.handleSubmit((vals) => unlockMutation.mutate(vals))}
            className="space-y-3"
          >
            {unlockError && (
              <Alert variant="destructive">
                <AlertDescription>{unlockError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="unlock-month-reason">Reason (min 5 characters)</Label>
              <Textarea
                id="unlock-month-reason"
                rows={3}
                placeholder="Why does this completed month need to be unlocked?"
                {...unlockForm.register('reason')}
              />
              {unlockForm.formState.errors.reason && (
                <p className="text-xs text-destructive">
                  {unlockForm.formState.errors.reason.message}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setUnlockOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={unlockMutation.isPending}>
                {unlockMutation.isPending ? 'Unlocking...' : 'Confirm Unlock'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
