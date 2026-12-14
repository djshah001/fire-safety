import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  Ban,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorCode, getApiErrorMessage } from '@/api/client';
import {
  addPayrollAdjustment,
  cancelPayrollRun,
  decidePayrollRun,
  deletePayrollAdjustment,
  downloadNeftPayoutFile,
  downloadTallyPayrollFile,
  formatInrMoney,
  hrPayrollRunDetailQuery,
  markPayrollPaid,
  PAYROLL_STATUS_META,
  recalculatePayrollRun,
  runPayslipDownloadUrl,
  submitPayrollRun,
  updatePayrollLine,
  type HrPayrollAdjustmentType,
  type HrPayrollLineDto,
  type HrPayrollLinePayoutMode,
} from '@/api/hrPayroll';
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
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

export function PayrollRunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const perms = userQuery.data?.permissions ?? [];

  const currentUserId = userQuery.data?.id ?? null;
  const isAdmin = perms.includes('system.access.all');
  const canPrepare = isAdmin || perms.includes('hr.payroll.prepare');
  const canApprove = isAdmin || perms.includes('hr.payroll.approve');
  const canMarkPaid = isAdmin || perms.includes('hr.payroll.mark_paid');
  const canExportNeft = isAdmin || perms.includes('hr.payroll.payout.export');
  const canExportTally = isAdmin || perms.includes('hr.payroll.tally.export');

  const detailQuery = useQuery(hrPayrollRunDetailQuery(id));
  const [dualApprovalBanner, setDualApprovalBanner] = useState(false);
  const [advanceConflictBanner, setAdvanceConflictBanner] = useState<string | null>(null);

  // Run workflow dialogs
  const [decisionDialog, setDecisionDialog] = useState<'approved' | 'rejected' | 'cancel' | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [paidDialog, setPaidDialog] = useState(false);
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentReference, setPaymentReference] = useState('');

  // Line Editor Sheet
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const selectedLine: HrPayrollLineDto | null =
    detailQuery.data?.lines.find((l) => l.id === selectedLineId) ?? null;
  const [tdsDraft, setTdsDraft] = useState('0.00');
  const [payoutModeDraft, setPayoutModeDraft] = useState<HrPayrollLinePayoutMode>('bank_transfer');
  const [holdReasonDraft, setHoldReasonDraft] = useState('');

  // Adjustment Form inside Line Sheet
  const [adjType, setAdjType] = useState<HrPayrollAdjustmentType>('arrears');
  const [adjDir, setAdjDir] = useState<'earning' | 'deduction'>('earning');
  const [adjEsicTaxable, setAdjEsicTaxable] = useState(true);
  const [adjAmount, setAdjAmount] = useState('');
  const [adjDesc, setAdjDesc] = useState('');

  function openLineSheet(line: HrPayrollLineDto) {
    setSelectedLineId(line.id);
    setTdsDraft(line.tdsAmount);
    setPayoutModeDraft(line.payoutMode);
    setHoldReasonDraft(line.holdReason ?? '');
    setAdjAmount('');
    setAdjDesc('');
  }

  function refreshRun() {
    void queryClient.invalidateQueries({ queryKey: ['hr', 'payroll', 'run', id] });
    void queryClient.invalidateQueries({ queryKey: ['hr', 'payroll', 'runs'] });
  }

  const recalcMutation = useMutation({
    mutationFn: () => {
      if (!detailQuery.data) throw new Error('Run not loaded');
      return recalculatePayrollRun(detailQuery.data.run.id, detailQuery.data.run.rowVersion);
    },
    onSuccess: () => {
      toast.success('Payroll lines recalculated.');
      setAdvanceConflictBanner(null);
      refreshRun();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const submitMutation = useMutation({
    mutationFn: () => {
      if (!detailQuery.data) throw new Error('Run not loaded');
      return submitPayrollRun(detailQuery.data.run.id, detailQuery.data.run.rowVersion);
    },
    onSuccess: () => {
      toast.success('Payroll run submitted for approval.');
      refreshRun();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const decisionMutation = useMutation({
    mutationFn: () => {
      if (!detailQuery.data || !decisionDialog) throw new Error('Run not loaded');
      if (decisionDialog === 'cancel') {
        return cancelPayrollRun(detailQuery.data.run.id, {
          reason: decisionReason.trim(),
          expectedVersion: detailQuery.data.run.rowVersion,
        });
      }
      return decidePayrollRun(detailQuery.data.run.id, {
        decision: decisionDialog,
        reason: decisionReason.trim() || undefined,
        expectedVersion: detailQuery.data.run.rowVersion,
      });
    },
    onSuccess: () => {
      toast.success(
        decisionDialog === 'approved'
          ? 'Payroll run approved and advance recoveries committed.'
          : decisionDialog === 'rejected'
            ? 'Payroll run returned to draft.'
            : 'Payroll run cancelled.',
      );
      setDualApprovalBanner(false);
      setAdvanceConflictBanner(null);
      setDecisionDialog(null);
      setDecisionReason('');
      refreshRun();
    },
    onError: (err) => {
      const code = getApiErrorCode(err);
      if (code === 'DUAL_APPROVAL_REQUIRED') {
        setDualApprovalBanner(true);
        setDecisionDialog(null);
        toast.warning('Dual-approval countersignature required before finalizing approval.');
        return;
      }
      if (code === 'ADVANCE_BALANCE_CHANGED') {
        const msg = getApiErrorMessage(err);
        setAdvanceConflictBanner(msg);
        setDecisionDialog(null);
        toast.error(msg);
        return;
      }
      toast.error(getApiErrorMessage(err));
    },
  });

  const markPaidMutation = useMutation({
    mutationFn: () => {
      if (!detailQuery.data) throw new Error('Run not loaded');
      return markPayrollPaid(detailQuery.data.run.id, {
        paymentDate,
        paymentReference: paymentReference.trim() || undefined,
        expectedVersion: detailQuery.data.run.rowVersion,
      });
    },
    onSuccess: () => {
      toast.success('Payroll marked paid and payslip PDF batch queued.');
      setPaidDialog(false);
      refreshRun();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const saveLineMutation = useMutation({
    mutationFn: () => {
      if (!detailQuery.data || !selectedLine) throw new Error('No line selected');
      return updatePayrollLine(detailQuery.data.run.id, selectedLine.id, {
        tdsAmount: tdsDraft,
        payoutMode: payoutModeDraft,
        holdReason: payoutModeDraft === 'hold' ? holdReasonDraft.trim() : null,
        expectedVersion: selectedLine.rowVersion,
      });
    },
    onSuccess: () => {
      toast.success('Payroll line updated.');
      refreshRun();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const addAdjMutation = useMutation({
    mutationFn: () => {
      if (!detailQuery.data || !selectedLine) throw new Error('No line selected');
      return addPayrollAdjustment(detailQuery.data.run.id, selectedLine.id, {
        adjustmentType: adjType,
        direction: adjDir,
        isEsicTaxable: adjEsicTaxable,
        amount: adjAmount,
        description: adjDesc.trim(),
      });
    },
    onSuccess: () => {
      toast.success('Adjustment added.');
      setAdjAmount('');
      setAdjDesc('');
      refreshRun();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteAdjMutation = useMutation({
    mutationFn: (adjId: string) => {
      if (!detailQuery.data || !selectedLine) throw new Error('No line selected');
      return deletePayrollAdjustment(detailQuery.data.run.id, selectedLine.id, adjId);
    },
    onSuccess: () => {
      toast.success('Adjustment removed.');
      refreshRun();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  async function handleNeftDownload(format: 'xlsx' | 'csv') {
    if (!id) return;
    try {
      const info = await downloadNeftPayoutFile(id, format);
      toast.success(
        `Exported ${info.exportedCount} verified transfer(s) (Skipped ${info.skippedUnverifiedCount} unverified, ${info.skippedChangedAfterApprovalCount} changed after approval, ${info.skippedHoldOrCashCount} hold/cash).`,
      );
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  }

  async function handleTallyDownload(format: 'tally_xml' | 'xlsx' | 'csv') {
    if (!id) return;
    try {
      const info = await downloadTallyPayrollFile(id, format);
      toast.success(`Balanced Tally voucher ${info.exportNumber} downloaded.`);
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    }
  }

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Could not load payroll run</AlertTitle>
        <AlertDescription>{getApiErrorMessage(detailQuery.error)}</AlertDescription>
      </Alert>
    );
  }

  const { run, lines, warnings } = detailQuery.data;
  const statusMeta = PAYROLL_STATUS_META[run.status];
  const isDraft = run.status === 'draft';
  const isSubmitted = run.status === 'submitted';
  const isApproved = run.status === 'approved';
  const isApprovedOrPaid = isApproved || run.status === 'paid';
  const markPaidBlockedSelfActor =
    !isAdmin &&
    Boolean(currentUserId) &&
    (currentUserId === run.preparedByUserId ||
      currentUserId === run.submittedByUserId ||
      currentUserId === run.approvedByUserId);
  const submitBlockedByNegativeNet = warnings.negativeNetEmployees.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Button asChild variant="ghost" size="sm" className="-ml-2">
            <Link to="/hr/payroll">
              <ArrowLeft className="mr-1 size-4" />
              Back to Payroll Runs
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              <Banknote className="size-6 text-primary" />
              {run.runNumber} · {run.yearMonth}
            </h1>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            <Badge variant="outline" className="capitalize">
              {run.runType.replace('_', '-')}
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isDraft && canPrepare && (
            <>
              <Button
                variant="outline"
                onClick={() => recalcMutation.mutate()}
                disabled={recalcMutation.isPending}
              >
                <RefreshCw className="mr-1.5 size-4" />
                Recalculate
              </Button>
              <Button
                onClick={() => submitMutation.mutate()}
                disabled={submitMutation.isPending || submitBlockedByNegativeNet}
                title={
                  submitBlockedByNegativeNet
                    ? 'Resolve lines with negative net pay before advance recovery before submitting.'
                    : undefined
                }
              >
                <Send className="mr-1.5 size-4" />
                Submit for Approval
              </Button>
            </>
          )}
          {isSubmitted && canApprove && (
            <>
              <Button
                variant="default"
                onClick={() => {
                  setDecisionReason('');
                  setDecisionDialog('approved');
                }}
              >
                <Check className="mr-1.5 size-4" />
                Approve Run
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setDecisionReason('');
                  setDecisionDialog('rejected');
                }}
              >
                <X className="mr-1.5 size-4" />
                Return to Draft
              </Button>
            </>
          )}
          {(isDraft || isSubmitted) && canPrepare && (
            <Button
              variant="ghost"
              onClick={() => {
                setDecisionReason('');
                setDecisionDialog('cancel');
              }}
            >
              <Ban className="mr-1.5 size-4 text-destructive" />
              Cancel
            </Button>
          )}
          {isApproved && canMarkPaid && (
            <Button
              onClick={() => setPaidDialog(true)}
              disabled={markPaidBlockedSelfActor}
              title={
                markPaidBlockedSelfActor
                  ? 'Segregation of duties: preparer, submitter, and approver cannot mark the same run paid (non-admin).'
                  : undefined
              }
            >
              Mark Paid &amp; Issue Payslips
            </Button>
          )}
          {isApprovedOrPaid && canExportNeft && (
            <Button variant="outline" onClick={() => handleNeftDownload('xlsx')}>
              <FileSpreadsheet className="mr-1.5 size-4" />
              NEFT Payout (.xlsx)
            </Button>
          )}
          {isApprovedOrPaid && canExportTally && (
            <Button variant="outline" onClick={() => handleTallyDownload('tally_xml')}>
              <Download className="mr-1.5 size-4" />
              Tally Voucher (.xml)
            </Button>
          )}
        </div>
      </div>

      {dualApprovalBanner && (
        <Alert variant="destructive">
          <ShieldAlert className="size-4" />
          <AlertTitle>Dual-Approval Countersignature Required</AlertTitle>
          <AlertDescription>
            Administrator self-approval exceeds threshold. Have another active Management or System Admin user countersign in{' '}
            <Link to="/approvals" className="underline font-medium">
              Approvals Inbox
            </Link>
            .
          </AlertDescription>
        </Alert>
      )}

      {advanceConflictBanner && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Advance Balances Changed Before Approval</AlertTitle>
          <AlertDescription>
            {advanceConflictBanner} Return this run to Draft and click Recalculate to sync live employee advance balances.
          </AlertDescription>
        </Alert>
      )}

      {isApproved && canMarkPaid && markPaidBlockedSelfActor && (
        <Alert>
          <ShieldAlert className="size-4" />
          <AlertTitle>Mark Paid Restricted by Segregation of Duties</AlertTitle>
          <AlertDescription className="text-xs">
            You prepared, submitted, or approved this payroll run, so a different Finance/Management user must mark it Paid &amp; Issue Payslips.
          </AlertDescription>
        </Alert>
      )}

      {(warnings.missingSalaryEmployees.length > 0 ||
        warnings.missedPunchEmployees.length > 0 ||
        warnings.unverifiedBankEmployees.length > 0 ||
        warnings.negativeNetEmployees.length > 0 ||
        warnings.excludedNoStructureEmployees.length > 0 ||
        warnings.statutorySwitchWarnings.length > 0) && (
        <Alert variant={warnings.negativeNetEmployees.length > 0 ? 'destructive' : 'default'}>
          <AlertTriangle className="size-4" />
          <AlertTitle>Pre-Submission &amp; Payout Warnings</AlertTitle>
          <AlertDescription className="space-y-1 text-xs">
            {warnings.missingSalaryEmployees.length > 0 && (
              <div>
                Missing salary structure (set structure or put line on hold):{' '}
                {warnings.missingSalaryEmployees.map((e) => e.employeeCode).join(', ')}
              </div>
            )}
            {warnings.excludedNoStructureEmployees.length > 0 && (
              <div>
                Excluded from run (no salary structure ever defined — does not block submit):{' '}
                {warnings.excludedNoStructureEmployees
                  .map((e) => `${e.employeeCode} (${e.employmentType})`)
                  .join(', ')}
              </div>
            )}
            {warnings.statutorySwitchWarnings.length > 0 && (
              <div>
                Employee PF/ESIC/PT flags active while company switch is off:{' '}
                {warnings.statutorySwitchWarnings
                  .map((e) => `${e.employeeCode} [${e.disabledCompanySwitches.join('/')}]`)
                  .join(', ')}
              </div>
            )}
            {warnings.missedPunchEmployees.length > 0 && (
              <div>
                Unresolved missed punches in attendance:{' '}
                {warnings.missedPunchEmployees
                  .map((e) => `${e.employeeCode} (${e.unresolvedMissedPunchDays}d)`)
                  .join(', ')}
              </div>
            )}
            {warnings.unverifiedBankEmployees.length > 0 && (
              <div>
                Unverified bank accounts (excluded from NEFT export until verified in HR-1):{' '}
                {warnings.unverifiedBankEmployees.map((e) => e.employeeCode).join(', ')}
              </div>
            )}
            {warnings.negativeNetEmployees.length > 0 && (
              <div className="font-medium">
                Submit blocked — Negative net pay before advance recovery (adjust deductions/TDS):{' '}
                {warnings.negativeNetEmployees
                  .map((e) => `${e.employeeCode} (${e.netBeforeAdvance})`)
                  .join(', ')}
              </div>
            )}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Employees</CardDescription>
            <CardTitle className="font-mono text-xl">{run.employeeCount}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Total Gross Earnings</CardDescription>
            <CardTitle className="font-mono text-xl">{formatInrMoney(run.totalGrossEarnings)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Advance Recoveries</CardDescription>
            <CardTitle className="font-mono text-xl">{formatInrMoney(run.totalAdvanceRecoveries)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Total Net Pay</CardDescription>
            <CardTitle className="font-mono text-xl">{formatInrMoney(run.totalNetPay)}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">Employer Statutory Cost</CardDescription>
            <CardTitle className="font-mono text-xl">{formatInrMoney(run.totalEmployerContributions)}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Payroll Register Lines</CardTitle>
          <CardDescription>
            Bank accounts remain masked in UI/PDF; raw accounts appear only in verified NEFT payout exports.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead className="text-right">Payable / LOP</TableHead>
                  <TableHead className="text-right">Gross</TableHead>
                  <TableHead className="text-right">Statutory + TDS</TableHead>
                  <TableHead className="text-right">Adv. EMI</TableHead>
                  <TableHead className="text-right">Net Pay</TableHead>
                  <TableHead>Payout &amp; Bank</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>
                      <div className="font-mono text-xs font-semibold">{line.employeeCode}</div>
                      <div className="text-sm font-medium">{line.employeeName}</div>
                      {line.adjustments.length > 0 && (
                        <Badge variant="outline" className="mt-0.5 text-[10px]">
                          {line.adjustments.length} adj.
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {line.payableDays}d / {line.lopDays}d
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {formatInrMoney(line.grossEarnings)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {formatInrMoney(
                        Number(line.empEpf) +
                          Number(line.empEsic) +
                          Number(line.ptAmount) +
                          Number(line.tdsAmount),
                      )}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {formatInrMoney(line.advanceRecoveryAmount)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm font-semibold">
                      {formatInrMoney(line.netPay)}
                    </TableCell>
                    <TableCell className="text-xs">
                      <Badge
                        variant={
                          line.payoutMode === 'hold'
                            ? 'destructive'
                            : line.bankVerificationStatusSnapshot === 'verified'
                              ? 'secondary'
                              : 'outline'
                        }
                      >
                        {line.payoutMode === 'bank_transfer'
                          ? `NEFT (${line.bankVerificationStatusSnapshot})`
                          : line.payoutMode}
                      </Badge>
                      {line.bankMaskedSnapshot && (
                        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {line.bankMaskedSnapshot}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1.5">
                        {isDraft && canPrepare && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openLineSheet(line)}
                          >
                            <Pencil className="mr-1 size-3.5" />
                            Adjust
                          </Button>
                        )}
                        {isApprovedOrPaid && (
                          <Button asChild size="sm" variant="outline">
                            <a href={runPayslipDownloadUrl(run.id, line.id, false)}>
                              <FileText className="mr-1 size-3.5" />
                              Payslip
                            </a>
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Sheet open={selectedLine !== null} onOpenChange={(o) => !o && setSelectedLineId(null)}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              Edit Line · {selectedLine?.employeeCode} {selectedLine?.employeeName}
            </SheetTitle>
            <SheetDescription>
              Adjust monthly TDS, payout hold mode, or add line earnings/deductions (draft only).
            </SheetDescription>
          </SheetHeader>

          {selectedLine && (
            <div className="mt-4 space-y-5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>TDS Amount (INR)</Label>
                  <Input value={tdsDraft} onChange={(e) => setTdsDraft(e.target.value)} />
                </div>
                <div>
                  <Label>Payout Mode</Label>
                  <Select
                    value={payoutModeDraft}
                    onValueChange={(v) => setPayoutModeDraft(v as HrPayrollLinePayoutMode)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="bank_transfer">Bank Transfer (NEFT)</SelectItem>
                      <SelectItem value="cheque_cash">Cheque / Cash</SelectItem>
                      <SelectItem value="hold">Hold Payout</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {payoutModeDraft === 'hold' && (
                <div>
                  <Label>Hold Reason</Label>
                  <Textarea
                    value={holdReasonDraft}
                    onChange={(e) => setHoldReasonDraft(e.target.value)}
                    rows={2}
                  />
                </div>
              )}

              <Button
                className="w-full"
                onClick={() => saveLineMutation.mutate()}
                disabled={saveLineMutation.isPending}
              >
                Save Line Settings
              </Button>

              <div className="border-t pt-4 space-y-3">
                <div className="text-sm font-semibold">Manual Adjustments (Arrears / Bonus / Penalty)</div>
                {selectedLine.adjustments.length > 0 && (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Type</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead className="w-10" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedLine.adjustments.map((adj) => (
                        <TableRow key={adj.id}>
                          <TableCell className="text-xs">
                            <span className="font-medium capitalize">
                              {adj.adjustmentType.replace(/_/g, ' ')} ({adj.direction})
                            </span>
                            <div className="text-muted-foreground">{adj.description}</div>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {formatInrMoney(adj.amount)}
                          </TableCell>
                          <TableCell>
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={() => deleteAdjMutation.mutate(adj.id)}
                              disabled={deleteAdjMutation.isPending}
                            >
                              <Trash2 className="size-3.5 text-destructive" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <Label>Type</Label>
                    <Select
                      value={adjType}
                      onValueChange={(v) => {
                        const nextType = v as HrPayrollAdjustmentType;
                        setAdjType(nextType);
                        setAdjDir(
                          nextType === 'penalty' || nextType === 'other_deduction'
                            ? 'deduction'
                            : 'earning',
                        );
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="arrears">Arrears</SelectItem>
                        <SelectItem value="bonus">Bonus</SelectItem>
                        <SelectItem value="site_allowance">Site Allowance</SelectItem>
                        <SelectItem value="reimbursement">Reimbursement</SelectItem>
                        <SelectItem value="other_earning">Other Earning</SelectItem>
                        <SelectItem value="penalty">Penalty</SelectItem>
                        <SelectItem value="other_deduction">Other Deduction</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Amount (INR)</Label>
                    <Input value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} />
                  </div>
                </div>
                <div>
                  <Label>Description</Label>
                  <Input
                    value={adjDesc}
                    onChange={(e) => setAdjDesc(e.target.value)}
                    placeholder="e.g. Backdated increment arrears"
                  />
                </div>
                {adjDir === 'earning' && (
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <Checkbox
                      checked={adjEsicTaxable}
                      onCheckedChange={(v) => setAdjEsicTaxable(Boolean(v))}
                    />
                    Include in ESIC Contribution Wages
                  </label>
                )}
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={addAdjMutation.isPending || !adjAmount || !adjDesc.trim()}
                  onClick={() => addAdjMutation.mutate()}
                >
                  <Plus className="mr-1.5 size-4" />
                  Add Adjustment
                </Button>
              </div>
            </div>
          )}

          <SheetFooter className="mt-6">
            <Button variant="outline" onClick={() => setSelectedLineId(null)}>
              Done
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={decisionDialog !== null} onOpenChange={(o) => !o && setDecisionDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {decisionDialog === 'approved'
                ? 'Approve Payroll Run'
                : decisionDialog === 'rejected'
                  ? 'Return Payroll Run to Draft'
                  : 'Cancel Payroll Run'}
            </DialogTitle>
            <DialogDescription>
              {decisionDialog === 'approved'
                ? 'Approving permanently locks this payroll run and commits advance recoveries. Approved runs cannot be cancelled; post-approval corrections are handled via next month’s payroll adjustments.'
                : 'Enter a clear reason.'}
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <Label>{decisionDialog === 'approved' ? 'Approval Notes (optional)' : 'Reason'}</Label>
            <Textarea
              value={decisionReason}
              onChange={(e) => setDecisionReason(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDecisionDialog(null)}>
              Close
            </Button>
            <Button
              variant={decisionDialog === 'cancel' ? 'destructive' : 'default'}
              disabled={decisionMutation.isPending}
              onClick={() => decisionMutation.mutate()}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={paidDialog} onOpenChange={setPaidDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark Payroll Paid</DialogTitle>
            <DialogDescription>
              Records payment date/reference, unlocks employee self-service payslips, and queues PDF generation.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Payment Date</Label>
              <Input
                type="date"
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
              />
            </div>
            <div>
              <Label>Payment Reference (UTR / Batch Ref)</Label>
              <Input
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g. NEFT-BATCH-20260501"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaidDialog(false)}>
              Cancel
            </Button>
            <Button onClick={() => markPaidMutation.mutate()} disabled={markPaidMutation.isPending}>
              Confirm Paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
