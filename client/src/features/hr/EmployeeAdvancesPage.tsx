import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Check, Coins, History, Plus, Search, ShieldAlert, Wallet, X } from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorCode, getApiErrorMessage } from '@/api/client';
import { hrEmployeesQuery } from '@/api/hr';
import {
  ADVANCE_STATUS_META,
  cancelAdvance,
  createAdvance,
  decideAdvance,
  formatInrMoney,
  hrAdvanceLedgerQuery,
  hrAdvancesQuery,
  repayAdvance,
  waiveAdvance,
  type HrAdvanceStatus,
  type HrEmployeeAdvanceDto,
} from '@/api/hrPayroll';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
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

function currentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function EmployeeAdvancesPage() {
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const perms = userQuery.data?.permissions ?? [];
  const canManage = perms.includes('system.access.all') || perms.includes('hr.advance.manage');
  const canApprove = perms.includes('system.access.all') || perms.includes('hr.advance.approve');

  const [statusFilter, setStatusFilter] = useState<HrAdvanceStatus | ''>('');
  const [search, setSearch] = useState('');
  const advancesQuery = useQuery(hrAdvancesQuery({ status: statusFilter, search }));
  const employeesQuery = useQuery(hrEmployeesQuery({ page: 1, pageSize: 100 }));

  const [dualApprovalBanner, setDualApprovalBanner] = useState(false);

  // Create Advance Dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [employeeId, setEmployeeId] = useState('');
  const [principalAmount, setPrincipalAmount] = useState('10000.00');
  const [monthlyEmiAmount, setMonthlyEmiAmount] = useState('2500.00');
  const [recoveryStartMonth, setRecoveryStartMonth] = useState(currentYearMonth);
  const [reason, setReason] = useState('');

  // Action Dialog (approve / reject / repay / waive / cancel)
  const [actionModal, setActionModal] = useState<{
    kind: 'approve' | 'reject' | 'repay' | 'waive' | 'cancel';
    item: HrEmployeeAdvanceDto;
  } | null>(null);
  const [actionAmount, setActionAmount] = useState('');
  const [actionReason, setActionReason] = useState('');

  // Ledger Drawer
  const [ledgerAdvance, setLedgerAdvance] = useState<HrEmployeeAdvanceDto | null>(null);
  const ledgerQuery = useQuery(hrAdvanceLedgerQuery(ledgerAdvance?.id ?? null));

  const createMutation = useMutation({
    mutationFn: () =>
      createAdvance({
        employeeId,
        principalAmount,
        monthlyEmiAmount,
        recoveryStartMonth,
        reason: reason.trim(),
      }),
    onSuccess: (created) => {
      toast.success(`Advance ${created.advanceNumber} created and routed for approval.`);
      setCreateOpen(false);
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'advances'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const actionMutation = useMutation({
    mutationFn: async () => {
      if (!actionModal) throw new Error('No advance selected.');
      const { kind, item } = actionModal;
      if (kind === 'approve') {
        return decideAdvance(item.id, {
          decision: 'approved',
          decisionReason: actionReason.trim() || undefined,
          expectedVersion: item.rowVersion,
        });
      }
      if (kind === 'reject') {
        return decideAdvance(item.id, {
          decision: 'rejected',
          decisionReason: actionReason.trim(),
          expectedVersion: item.rowVersion,
        });
      }
      if (kind === 'cancel') {
        return cancelAdvance(item.id, {
          reason: actionReason.trim() || undefined,
          expectedVersion: item.rowVersion,
        });
      }
      if (kind === 'repay') {
        return repayAdvance(item.id, {
          amount: actionAmount,
          reason: actionReason.trim(),
          expectedVersion: item.rowVersion,
        });
      }
      return waiveAdvance(item.id, {
        amount: actionAmount.trim() || undefined,
        reason: actionReason.trim(),
        expectedVersion: item.rowVersion,
      });
    },
    onSuccess: () => {
      toast.success('Employee advance updated.');
      setDualApprovalBanner(false);
      setActionModal(null);
      setActionAmount('');
      setActionReason('');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'advances'] });
    },
    onError: (err) => {
      if (getApiErrorCode(err) === 'DUAL_APPROVAL_REQUIRED') {
        setDualApprovalBanner(true);
        setActionModal(null);
        toast.warning('Dual-approval countersignature is required before finalizing this advance.');
        return;
      }
      toast.error(getApiErrorMessage(err));
    },
  });

  const items = advancesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Wallet className="size-6 text-primary" />
            Employee Salary Advances
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage advance disbursements, EMI recovery schedules, manual repayments, and append-only ledgers.
          </p>
        </div>
        {canManage && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1.5 size-4" />
            New Advance Request
          </Button>
        )}
      </div>

      {dualApprovalBanner && (
        <Alert variant="destructive">
          <ShieldAlert className="size-4" />
          <AlertTitle>Dual-Approval Countersignature Required</AlertTitle>
          <AlertDescription>
            This administrator self-approval exceeds the commercial threshold. Have another active Management or System Admin user countersign in{' '}
            <Link to="/approvals" className="underline font-medium">
              Approvals Inbox
            </Link>
            , then retry.
          </AlertDescription>
        </Alert>
      )}

      {advancesQuery.isError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load advances</AlertTitle>
          <AlertDescription>{getApiErrorMessage(advancesQuery.error)}</AlertDescription>
        </Alert>
      )}

      <Alert>
        <AlertTitle>Tally Recording Note</AlertTitle>
        <AlertDescription>
          Advance disbursements and manual repayments are recorded in Tally directly by the accountant. Monthly payroll advance recoveries export automatically inside the balanced Tally salary voucher.
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Advances Register</CardTitle>
            <CardDescription>{items.length} record(s)</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={statusFilter || 'all'}
              onValueChange={(v) => setStatusFilter(v === 'all' ? '' : (v as HrAdvanceStatus))}
            >
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="settled">Settled</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Advance # or employee..."
                className="w-56 pl-8"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {advancesQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No employee advances match this filter.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Advance #</TableHead>
                    <TableHead>Employee</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Principal</TableHead>
                    <TableHead className="text-right">EMI / Mo</TableHead>
                    <TableHead className="text-right">Remaining</TableHead>
                    <TableHead>Start Month</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((adv) => {
                    const meta = ADVANCE_STATUS_META[adv.status];
                    return (
                      <TableRow key={adv.id}>
                        <TableCell className="font-mono text-xs font-semibold">
                          {adv.advanceNumber}
                        </TableCell>
                        <TableCell>
                          <div className="font-mono text-xs">{adv.employeeCode}</div>
                          <div className="text-sm font-medium">{adv.employeeName}</div>
                        </TableCell>
                        <TableCell>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {formatInrMoney(adv.principalAmount)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {formatInrMoney(adv.monthlyEmiAmount)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm font-semibold">
                          {formatInrMoney(adv.remainingBalance)}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{adv.recoveryStartMonth}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setLedgerAdvance(adv)}
                            >
                              <History className="mr-1 size-3.5" />
                              Ledger
                            </Button>
                            {adv.status === 'pending' && canApprove && (
                              <>
                                <Button
                                  size="sm"
                                  variant="default"
                                  onClick={() => {
                                    setActionReason('');
                                    setActionModal({ kind: 'approve', item: adv });
                                  }}
                                >
                                  <Check className="mr-1 size-3.5" />
                                  Approve
                                </Button>
                                <Button
                                  size="sm"
                                  variant="destructive"
                                  onClick={() => {
                                    setActionReason('');
                                    setActionModal({ kind: 'reject', item: adv });
                                  }}
                                >
                                  <X className="mr-1 size-3.5" />
                                  Reject
                                </Button>
                              </>
                            )}
                            {adv.status === 'pending' && canManage && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setActionReason('');
                                  setActionModal({ kind: 'cancel', item: adv });
                                }}
                              >
                                Cancel
                              </Button>
                            )}
                            {adv.status === 'active' && canManage && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setActionAmount(adv.remainingBalance);
                                  setActionReason('');
                                  setActionModal({ kind: 'repay', item: adv });
                                }}
                              >
                                <Coins className="mr-1 size-3.5" />
                                Repay
                              </Button>
                            )}
                            {adv.status === 'active' && canApprove && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setActionAmount(adv.remainingBalance);
                                  setActionReason('');
                                  setActionModal({ kind: 'waive', item: adv });
                                }}
                              >
                                Waive
                              </Button>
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
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New Salary Advance Request</DialogTitle>
            <DialogDescription>
              Advances must be approved by an independent approver (`hr.advance.approve`) before EMI recovery begins.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Employee</Label>
              <Select value={employeeId} onValueChange={setEmployeeId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select active employee..." />
                </SelectTrigger>
                <SelectContent>
                  {(employeesQuery.data?.items ?? [])
                    .filter((e) => e.employmentStatus !== 'exited')
                    .map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.employeeCode} · {emp.fullName}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <Label>Principal (INR)</Label>
                <Input value={principalAmount} onChange={(e) => setPrincipalAmount(e.target.value)} />
              </div>
              <div>
                <Label>Monthly EMI</Label>
                <Input value={monthlyEmiAmount} onChange={(e) => setMonthlyEmiAmount(e.target.value)} />
              </div>
              <div>
                <Label>Start Month</Label>
                <Input
                  value={recoveryStartMonth}
                  onChange={(e) => setRecoveryStartMonth(e.target.value)}
                  placeholder="YYYY-MM"
                />
              </div>
            </div>
            <div>
              <Label>Reason</Label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                placeholder="Reason for advance (minimum 5 characters)..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending || !employeeId || reason.trim().length < 5}
            >
              Submit Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={actionModal !== null} onOpenChange={(o) => !o && setActionModal(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="capitalize">
              {actionModal?.kind} Advance · {actionModal?.item.advanceNumber}
            </DialogTitle>
            <DialogDescription>
              {actionModal?.item.employeeCode} · {actionModal?.item.employeeName} (Remaining:{' '}
              {formatInrMoney(actionModal?.item.remainingBalance)})
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {(actionModal?.kind === 'repay' || actionModal?.kind === 'waive') && (
              <div>
                <Label>Amount (INR)</Label>
                <Input value={actionAmount} onChange={(e) => setActionAmount(e.target.value)} />
              </div>
            )}
            <div>
              <Label>
                {actionModal?.kind === 'approve' ? 'Approval Note (optional)' : 'Reason'}
              </Label>
              <Textarea
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                rows={3}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setActionModal(null)}>
              Close
            </Button>
            <Button
              variant={actionModal?.kind === 'reject' ? 'destructive' : 'default'}
              disabled={actionMutation.isPending}
              onClick={() => actionMutation.mutate()}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Sheet
        open={ledgerAdvance !== null}
        onOpenChange={(open) => {
          if (!open) setLedgerAdvance(null);
        }}
      >
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Advance Ledger · {ledgerAdvance?.advanceNumber}</SheetTitle>
            <SheetDescription>
              {ledgerAdvance?.employeeCode} · {ledgerAdvance?.employeeName}
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4">
            {ledgerQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : (ledgerQuery.data?.entries ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No ledger entries posted yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Entry Type</TableHead>
                    <TableHead className="text-right">Delta</TableHead>
                    <TableHead className="text-right">Balance After</TableHead>
                    <TableHead>Reason</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(ledgerQuery.data?.entries ?? []).map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="text-xs font-medium capitalize">
                        {e.entryType.replace(/_/g, ' ')}
                        {e.payrollRunNumber ? (
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {e.payrollRunNumber}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {formatInrMoney(e.amountDelta)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold">
                        {formatInrMoney(e.balanceAfter)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{e.reason}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
