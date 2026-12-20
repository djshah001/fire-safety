import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  IndianRupee,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  createPaymentMilestone,
  deletePaymentMilestone,
  normalizePaymentMilestones,
  projectMilestonesQuery,
  projectPaymentScheduleQuery,
  updatePaymentMilestone,
  type PaymentScheduleRow,
  type PaymentTriggerGateCode,
  type PaymentTriggerType,
} from '@/api/execution';
import {
  allocateReceipt,
  createInvoiceFromMilestone,
  createInvoiceFromPaymentMilestone,
  createReceipt,
  invoicesQuery,
  projectCreditNotesQuery,
  projectPnlQuery,
  receiptsQuery,
  vendorBillsQuery,
  verifyReceipt,
  type CustomerReceipt,
  type PaymentMethod,
} from '@/api/finance';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { financeStatusTone, formatFinanceStatus, formatInr } from './financeFormat';
import { InvoiceDetailSheet } from './InvoiceDetailSheet';
import { VendorBillDetailSheet } from './VendorBillDetailSheet';

export function ProjectFinanceTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const permissions = userQuery.data?.permissions ?? [];

  const canReadPnl =
    permissions.includes('system.access.all') || permissions.includes('finance.pnl.read');
  const canReadInvoices =
    permissions.includes('system.access.all') || permissions.includes('finance.invoice.read');
  const canManageInvoices =
    permissions.includes('system.access.all') || permissions.includes('finance.invoice.manage');
  const canReadReceipts =
    permissions.includes('system.access.all') || permissions.includes('finance.receipt.read');
  const canManageReceipts =
    permissions.includes('system.access.all') || permissions.includes('finance.receipt.manage');
  const canVerifyReceipts =
    permissions.includes('system.access.all') || permissions.includes('finance.receipt.verify');
  const canReadBills =
    permissions.includes('system.access.all') ||
    permissions.includes('finance.vendor_bill.read');

  const pnlQuery = useQuery(projectPnlQuery(projectId, canReadPnl));
  const invQuery = useQuery({
    ...invoicesQuery({ projectId, page: 1, pageSize: 50 }),
    enabled: canReadInvoices,
  });
  const cnQuery = useQuery(projectCreditNotesQuery(projectId, canReadInvoices));
  const rcpQuery = useQuery({
    ...receiptsQuery({ projectId, page: 1, pageSize: 50 }),
    enabled: canReadReceipts,
  });
  const billsQuery = useQuery({
    ...vendorBillsQuery({ projectId, page: 1, pageSize: 50 }),
    enabled: canReadBills,
  });
  const paymentScheduleQuery = useQuery(projectPaymentScheduleQuery(projectId));
  const executionMilestonesQuery = useQuery(projectMilestonesQuery(projectId));

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [milestoneToBill, setMilestoneToBill] = useState<{
    id: string;
    milestoneNumber: string;
    name: string;
    billingPercentage: string;
  } | null>(null);
  const [paymentRowToBill, setPaymentRowToBill] = useState<PaymentScheduleRow | null>(null);
  const [scheduleSheetOpen, setScheduleSheetOpen] = useState(false);
  const [editingScheduleRow, setEditingScheduleRow] = useState<PaymentScheduleRow | null>(null);
  const [pmTitle, setPmTitle] = useState('');
  const [pmPct, setPmPct] = useState('10.00');
  const [pmTriggerType, setPmTriggerType] = useState<PaymentTriggerType>('on_gate_verified');
  const [pmLinkedMsId, setPmLinkedMsId] = useState('none');
  const [pmGateType, setPmGateType] = useState<PaymentTriggerGateCode>('pod_delivery');
  const [msTaxPct, setMsTaxPct] = useState('0.00');
  const [msTaxLabel, setMsTaxLabel] = useState('');
  const [msRetention, setMsRetention] = useState('0.00');

  const [receiptOpen, setReceiptOpen] = useState(false);
  const [rcpMethod, setRcpMethod] = useState<PaymentMethod>('bank_transfer');
  const [rcpDate, setRcpDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rcpAmount, setRcpAmount] = useState('');
  const [rcpRef, setRcpRef] = useState('');
  const [allocReceipt, setAllocReceipt] = useState<CustomerReceipt | null>(null);
  const [allocInputs, setAllocInputs] = useState<Record<string, string>>({});

  const invalidateFinance = () => {
    queryClient.invalidateQueries({ queryKey: ['finance'] });
    queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
  };

  const genMilestoneInvMutation = useMutation({
    mutationFn: () => {
      if (paymentRowToBill) {
        return createInvoiceFromPaymentMilestone(projectId, paymentRowToBill.id, {
          taxPercent: msTaxPct || '0.00',
          taxLabel: Number(msTaxPct) > 0 ? msTaxLabel.trim() : null,
          retentionAmount: msRetention || '0.00',
          idempotencyKey: `pm-inv-${paymentRowToBill.id}-v${paymentRowToBill.rowVersion}-${msTaxPct || '0'}-${msRetention || '0'}`,
        });
      }
      return createInvoiceFromMilestone(milestoneToBill!.id, {
        taxPercent: msTaxPct || '0.00',
        taxLabel: Number(msTaxPct) > 0 ? msTaxLabel.trim() : null,
        retentionAmount: msRetention || '0.00',
        idempotencyKey: `ms-inv-${milestoneToBill!.id}-${msTaxPct || '0'}-${msRetention || '0'}`,
      });
    },
    onSuccess: (created) => {
      toast.success(`Draft invoice ${created.invoiceNumber} generated`);
      setMilestoneToBill(null);
      setPaymentRowToBill(null);
      setMsTaxPct('0.00');
      setMsTaxLabel('');
      setMsRetention('0.00');
      invalidateFinance();
      setSelectedInvoiceId(created.id);
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to generate invoice')),
  });

  const saveScheduleRowMutation = useMutation({
    mutationFn: () => {
      const payload = {
        title: pmTitle.trim(),
        billingPercentage: pmPct || '0.00',
        triggerType: pmTriggerType,
        linkedMilestoneId: pmTriggerType === 'on_milestone_complete' && pmLinkedMsId !== 'none' ? pmLinkedMsId : null,
        requiredGateType: pmTriggerType === 'on_gate_verified' ? pmGateType : null,
      };
      if (editingScheduleRow) {
        return updatePaymentMilestone(projectId, editingScheduleRow.id, {
          ...payload,
          expectedVersion: editingScheduleRow.rowVersion,
        });
      }
      return createPaymentMilestone(projectId, payload);
    },
    onSuccess: () => {
      toast.success(editingScheduleRow ? 'Payment stage updated' : 'Payment stage added');
      setScheduleSheetOpen(false);
      setEditingScheduleRow(null);
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to save payment stage')),
  });

  const deleteScheduleRowMutation = useMutation({
    mutationFn: (rowId: string) => deletePaymentMilestone(projectId, rowId),
    onSuccess: () => {
      toast.success('Payment stage removed');
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to delete payment stage')),
  });

  const normalizeScheduleMutation = useMutation({
    mutationFn: () => normalizePaymentMilestones(projectId),
    onSuccess: () => {
      toast.success('Uninvoiced payment percentages normalized to 100.00%');
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to normalize payment schedule')),
  });

  const openScheduleEditor = (row: PaymentScheduleRow | null) => {
    setEditingScheduleRow(row);
    if (row) {
      setPmTitle(row.title);
      setPmPct(row.billingPercentage);
      setPmTriggerType(row.triggerType);
      setPmLinkedMsId(row.linkedMilestoneId ?? 'none');
      setPmGateType((row.requiredGateType as PaymentTriggerGateCode) ?? 'pod_delivery');
    } else {
      setPmTitle('');
      setPmPct('10.00');
      setPmTriggerType('on_gate_verified');
      setPmLinkedMsId('none');
      setPmGateType('pod_delivery');
    }
    setScheduleSheetOpen(true);
  };

  const createReceiptMutation = useMutation({
    mutationFn: () =>
      createReceipt({
        projectId,
        paymentMethod: rcpMethod,
        receiptDate: rcpDate,
        amount: rcpAmount,
        referenceNumber: rcpRef,
      }),
    onSuccess: (created) => {
      toast.success(`Receipt ${created.receiptNumber} recorded`);
      setReceiptOpen(false);
      setRcpAmount('');
      setRcpRef('');
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to record receipt')),
  });

  const verifyReceiptMutation = useMutation({
    mutationFn: (r: CustomerReceipt) => verifyReceipt(r.id, r.rowVersion),
    onSuccess: (verified) => {
      toast.success(`Receipt ${verified.receiptNumber} verified`);
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to verify receipt')),
  });

  const allocateMutation = useMutation({
    mutationFn: () => {
      const allocations = Object.entries(allocInputs)
        .filter(([, amt]) => Number(amt) > 0)
        .map(([invoiceId, amt]) => ({ invoiceId, amount: amt }));
      return allocateReceipt(allocReceipt!.id, {
        expectedVersion: allocReceipt!.rowVersion,
        idempotencyKey: `proj-alloc-${allocReceipt!.id}-v${allocReceipt!.rowVersion}`,
        allocations,
      });
    },
    onSuccess: (updated) => {
      toast.success(`Allocated ${updated.receiptNumber}`);
      setAllocReceipt(null);
      setAllocInputs({});
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Allocation failed')),
  });

  const pnl = pnlQuery.data;
  const totalCollectedNum = Number(pnl?.collections.totalCollected ?? 0);
  const cashNum = Number(pnl?.collections.collectedCash ?? 0);
  const cashSharePct = totalCollectedNum > 0 ? Math.round((cashNum / totalCollectedNum) * 100) : 0;
  const nonCashSharePct = totalCollectedNum > 0 ? 100 - cashSharePct : 0;

  const openProjectInvoices = (invQuery.data?.items ?? []).filter(
    (inv) =>
      (inv.status === 'issued' || inv.status === 'partially_paid') && Number(inv.balanceDue) > 0,
  );

  return (
    <div className="space-y-6">
      {/* P&L Summary Cards */}
      {canReadPnl && pnlQuery.isPending && (
        <div className="grid gap-4 md:grid-cols-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      )}

      {pnl && (
        <>
          <section
            aria-label="Project financial summary"
            className="overflow-hidden rounded-md border border-border bg-card"
          >
            <div className="grid divide-y divide-border sm:grid-cols-2 sm:divide-x lg:grid-cols-4 lg:divide-y-0">
              <div className="space-y-1 px-4 py-3">
                <p className="text-xs text-muted-foreground">Revised Contract Value</p>
                <p className="font-mono text-xl font-semibold text-foreground tabular-nums">
                  {formatInr(pnl.revenue.revisedContractValue)}
                </p>
                <p className="font-mono text-xs text-muted-foreground tabular-nums">
                  Base {formatInr(pnl.revenue.originalContractValue)} + Var{' '}
                  {formatInr(pnl.revenue.variationCostDelta)}
                </p>
              </div>

              <div className="space-y-1 px-4 py-3">
                <p className="text-xs text-muted-foreground">Net Billed &amp; Receivables</p>
                <p className="font-mono text-xl font-semibold text-foreground tabular-nums">
                  {formatInr(pnl.revenue.netBilled)}
                </p>
                <p className="font-mono text-xs text-muted-foreground tabular-nums">
                  Receivable due: {formatInr(pnl.revenue.outstandingReceivables)}
                </p>
              </div>

              <div className="space-y-1.5 px-4 py-3">
                <p className="text-xs text-muted-foreground">Total Collected (Cash + Non-Cash)</p>
                <p className="font-mono text-xl font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                  {formatInr(pnl.collections.totalCollected)}
                </p>
                <div className="flex justify-between font-mono text-xs text-muted-foreground tabular-nums">
                  <span>Cash: {formatInr(pnl.collections.collectedCash)}</span>
                  <span>Bank: {formatInr(pnl.collections.collectedNonCash)}</span>
                </div>
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div className="bg-amber-500" style={{ width: `${cashSharePct}%` }} />
                  <div className="bg-blue-500" style={{ width: `${nonCashSharePct}%` }} />
                </div>
                {pnl.collections.paymentPlan.cashPercentage && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    Plan: {pnl.collections.paymentPlan.cashPercentage}% Cash /{' '}
                    {pnl.collections.paymentPlan.nonCashPercentage}% Non-Cash
                  </p>
                )}
              </div>

              <div className="space-y-1 px-4 py-3">
                <p className="text-xs text-muted-foreground">Actual Cost &amp; Realized Margin</p>
                <p className="font-mono text-xl font-semibold text-foreground tabular-nums">
                  {formatInr(pnl.costs.totalActualCost)}
                </p>
                <p className="text-xs text-muted-foreground">
                  Margin:{' '}
                  <span
                    className={cn(
                      'font-mono font-semibold tabular-nums',
                      Number(pnl.margins.realizedGrossMargin) >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-destructive',
                    )}
                  >
                    {formatInr(pnl.margins.realizedGrossMargin)} ({pnl.margins.realizedMarginPercent}%)
                  </span>
                </p>
                <p className="font-mono text-xs text-muted-foreground tabular-nums">
                  Bills {formatInr(pnl.costs.approvedVendorBills)} · Stock{' '}
                  {formatInr(pnl.costs.siteConsumedStockValue)} · Exp{' '}
                  {formatInr(pnl.costs.approvedPettyExpenses)}
                </p>
              </div>
            </div>
          </section>

          {/* Consumables Spend vs Misc Allowance & Bundle Variance */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="overflow-hidden rounded-md border border-border bg-card">
              <div className="border-b border-border px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    Site Consumables Spend vs. Misc Allowance
                  </h3>
                  {Number(pnl.costs.consumablesSpent ?? '0') >
                    Number(pnl.costs.projectMiscAllowance ?? '0') && (
                    <Badge variant="destructive" className="gap-1 text-xs">
                      <AlertTriangle className="size-3" />
                      Over Misc Allowance
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Site consumable POs and store MIRs against accepted quotation miscellaneous allowance
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 px-4 py-3 text-xs sm:grid-cols-4">
                <div>
                  <p className="text-muted-foreground">Misc Allowance</p>
                  <p className="font-mono font-semibold tabular-nums">
                    {formatInr(pnl.costs.projectMiscAllowance ?? '0')}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Consumables Spent</p>
                  <p className="font-mono font-semibold tabular-nums">
                    {formatInr(pnl.costs.consumablesSpent ?? '0')}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Consumable POs</p>
                  <p className="font-mono tabular-nums">
                    {formatInr(pnl.costs.siteConsumablePoCost ?? '0')}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Consumable MIRs</p>
                  <p className="font-mono tabular-nums">
                    {formatInr(pnl.costs.siteConsumableMirCost ?? '0')}
                  </p>
                </div>
              </div>
            </section>

            {(pnl.bundleCostVariances?.length ?? 0) > 0 && (
              <section className="overflow-hidden rounded-md border border-border bg-card">
                <div className="border-b border-border px-4 py-3">
                  <h3 className="text-sm font-semibold text-foreground">
                    Bundled Accessories Cost Variance
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    PO &amp; MIR costs of internal bundled accessories rolled onto parent scope lines
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                      <TableRow>
                        <TableHead className="px-3 py-2 text-xs">Parent Line</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">Quoted</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">Bundled Cost</TableHead>
                        <TableHead className="px-3 py-2 text-right text-xs">Variance</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pnl.bundleCostVariances!.map((b) => (
                        <TableRow key={b.parentQuotationLineId} className="transition-colors duration-150 hover:bg-muted/40">
                          <TableCell className="px-3 py-2 text-xs">
                            <p className="max-w-[190px] truncate font-medium">{b.itemName}</p>
                            <p className="font-mono text-xs text-muted-foreground tabular-nums">
                              #{b.lineNumber} · {b.itemCode} · +{b.childCount} bundled (
                              {b.bundlePricingMode === 'lump_sum_parent' ? 'Lump Sum' : 'Rollup'})
                            </p>
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                            {formatInr(b.quotedRevenue)}
                          </TableCell>
                          <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                            {formatInr(b.actualBundledCost)}
                          </TableCell>
                          <TableCell
                            className={cn(
                              'px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums',
                              Number(b.variance) >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-destructive',
                            )}
                          >
                            {formatInr(b.variance)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </section>
            )}
          </div>

          {/* Separate Customer Payment Schedule (Active for payment_schedule projects) */}
          {paymentScheduleQuery.data?.billingMode === 'payment_schedule' && (
            <section className="overflow-hidden rounded-md border border-border bg-card">
              <div className="border-b border-border px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      Customer Payment Schedule
                    </h3>
                    <p className="font-mono text-xs text-muted-foreground tabular-nums">
                      Non-Cash Ceiling: {formatInr(paymentScheduleQuery.data.summary.nonCashCeiling)} · Billed:{' '}
                      {formatInr(paymentScheduleQuery.data.summary.totalInvoicedNonCash)} · Remaining Cap:{' '}
                      {formatInr(paymentScheduleQuery.data.summary.remainingNonCashCap)} · Cash Scheduled:{' '}
                      {formatInr(paymentScheduleQuery.data.summary.totalCashScheduled)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'font-mono text-xs font-semibold tabular-nums',
                        paymentScheduleQuery.data.summary.baseContractPercentSum === '100.00'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-destructive',
                      )}
                    >
                      Base: {paymentScheduleQuery.data.summary.baseContractPercentSum}%
                    </span>
                    {paymentScheduleQuery.data.summary.baseContractPercentSum !== '100.00' &&
                      canManageInvoices && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          disabled={normalizeScheduleMutation.isPending}
                          onClick={() => normalizeScheduleMutation.mutate()}
                        >
                          Normalize to 100%
                        </Button>
                      )}
                    {canManageInvoices && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => openScheduleEditor(null)}
                      >
                        <Plus className="mr-1 size-3" />
                        Add Payment Stage
                      </Button>
                    )}
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                    <TableRow>
                      <TableHead className="px-3 py-2 text-xs">Stage</TableHead>
                      <TableHead className="px-3 py-2 text-xs">When to Bill</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">%</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Non-Cash</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Cash</TableHead>
                      <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                      <TableHead className="px-3 py-2 text-right text-xs">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paymentScheduleQuery.data.rows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="px-3 py-8 text-center text-xs text-muted-foreground">
                          No payment schedule stages configured yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      paymentScheduleQuery.data.rows.map((row) => {
                        const canMutateRow =
                          canManageInvoices &&
                          row.billingStatus !== 'invoiced' &&
                          row.billingStatus !== 'credited' &&
                          row.invoiceId === null;
                        return (
                          <TableRow key={row.id} className="transition-colors duration-150 hover:bg-muted/40">
                            <TableCell className="px-3 py-2 text-xs font-medium">
                              <div>{row.title}</div>
                              {row.rowType !== 'base_contract' && (
                                <Badge variant="outline" className="mt-0.5 text-xs font-normal">
                                  {row.rowType === 'variation_addition' ? 'Variation +' : 'Variation Credit'}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                              {row.triggerType === 'on_project_start' && 'On Project Start'}
                              {row.triggerType === 'on_gate_verified' &&
                                `Gate: ${row.requiredGateType ?? 'verified'}`}
                              {row.triggerType === 'on_milestone_complete' &&
                                `Milestone: ${row.linkedMilestoneNumber ?? row.linkedMilestoneName ?? 'Linked'}`}
                              {row.triggerType === 'variation' && 'Approved Variation'}
                              {row.needsTriggerRelink && (
                                <Badge variant="destructive" className="ml-1.5 gap-1 text-xs">
                                  <AlertTriangle className="size-3" />
                                  Needs trigger relink
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                              {row.billingPercentage}%
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                              {formatInr(row.nonCashAmount)}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right font-mono text-xs text-muted-foreground tabular-nums">
                              {formatInr(row.cashAmount)}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-xs">
                              {row.billingStatus === 'ready_for_invoicing' && (
                                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                                  <span className="size-2 rounded-full bg-emerald-500" />
                                  Ready to Invoice
                                </span>
                              )}
                              {row.billingStatus === 'invoiced' && (
                                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                                  Invoiced {row.invoiceNumber ? `· ${row.invoiceNumber}` : ''}
                                </span>
                              )}
                              {row.billingStatus === 'pending' && (
                                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                                  <span className="size-2 rounded-full bg-muted-foreground/60" />
                                  Pending Trigger
                                </span>
                              )}
                              {row.billingStatus === 'credited' && (
                                <span className="text-muted-foreground">Credited</span>
                              )}
                            </TableCell>
                            <TableCell className="px-3 py-2 text-right">
                              <div className="flex items-center justify-end gap-1">
                                {canManageInvoices &&
                                  row.billingStatus === 'ready_for_invoicing' &&
                                  Number(row.nonCashAmount) > 0 && (
                                    <Button
                                      size="sm"
                                      className="h-7 text-xs"
                                      onClick={() => setPaymentRowToBill(row)}
                                    >
                                      <FilePlus2 className="mr-1 size-3" />
                                      Generate Invoice
                                    </Button>
                                  )}
                                {canMutateRow && (
                                  <>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button
                                          size="icon"
                                          variant="ghost"
                                          className="size-7 text-muted-foreground hover:text-foreground"
                                          aria-label={`Edit ${row.title}`}
                                          onClick={() => openScheduleEditor(row)}
                                        >
                                          <Pencil className="size-3.5" />
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>Edit Stage</TooltipContent>
                                    </Tooltip>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <Button
                                          size="icon"
                                          variant="ghost"
                                          className="size-7 text-muted-foreground hover:text-destructive"
                                          aria-label={`Delete ${row.title}`}
                                          disabled={deleteScheduleRowMutation.isPending}
                                          onClick={() => deleteScheduleRowMutation.mutate(row.id)}
                                        >
                                          <Trash2 className="size-3.5" />
                                        </Button>
                                      </TooltipTrigger>
                                      <TooltipContent>Delete Stage</TooltipContent>
                                    </Tooltip>
                                  </>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </section>
          )}

          {/* Billable Milestones Banner (Legacy Milestone Projects Only) */}
          {paymentScheduleQuery.data?.billingMode !== 'payment_schedule' &&
            pnl.billableMilestones.length > 0 && (
            <Alert className="border-emerald-500/30 bg-emerald-500/5">
              <IndianRupee className="size-4 text-emerald-600 dark:text-emerald-400" />
              <AlertTitle className="text-xs font-semibold">
                {pnl.billableMilestones.length} Completed Milestone(s) Ready for Invoicing
              </AlertTitle>
              <AlertDescription className="mt-2 space-y-2 text-xs">
                {pnl.billableMilestones.map((ms) => (
                  <div
                    key={ms.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2"
                  >
                    <div>
                      <span className="font-mono font-semibold">{ms.milestoneNumber}</span> —{' '}
                      {ms.name}{' '}
                      <Badge variant="outline" className="ml-1 font-mono text-xs">
                        {ms.billingPercentage}% billing
                      </Badge>
                    </div>
                    {canManageInvoices && (
                      <Button
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => setMilestoneToBill(ms)}
                      >
                        <FilePlus2 className="mr-1.5 size-3" />
                        Generate Invoice
                      </Button>
                    )}
                  </div>
                ))}
              </AlertDescription>
            </Alert>
          )}
        </>
      )}

      {/* Sub-tabs */}
      <Tabs defaultValue="invoices" className="space-y-4">
        <TabsList>
          <TabsTrigger value="invoices" className="text-xs">
            Invoices & Credit Notes ({invQuery.data?.total ?? 0})
          </TabsTrigger>
          <TabsTrigger value="receipts" className="text-xs">
            Receipts ({rcpQuery.data?.total ?? 0})
          </TabsTrigger>
          <TabsTrigger value="vendor-bills" className="text-xs">
            Vendor Bills ({billsQuery.data?.total ?? 0})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="invoices" className="space-y-4">
          <section className="overflow-hidden rounded-md border border-border bg-card">
            <div className="border-b border-border px-4 py-3">
              <h3 className="text-sm font-semibold text-foreground">Project Invoices</h3>
              <p className="text-xs text-muted-foreground">
                Click any row to issue immutable PDF, inspect allocations, or raise a credit note.
              </p>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                  <TableRow>
                    <TableHead className="px-3 py-2 text-xs">Invoice #</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Date / Due</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">Grand Total</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">Balance Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(invQuery.data?.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="px-3 py-8 text-center text-xs text-muted-foreground">
                        No customer invoices for this project yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    (invQuery.data?.items ?? []).map((inv) => (
                      <TableRow
                        key={inv.id}
                        className="cursor-pointer transition-colors duration-150 hover:bg-muted/40"
                        onClick={() => setSelectedInvoiceId(inv.id)}
                      >
                        <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                          {inv.invoiceNumber}
                        </TableCell>
                        <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                          {inv.invoiceDate} / {inv.dueDate}
                        </TableCell>
                        <TableCell className="px-3 py-2">
                          <Badge
                            variant="outline"
                            className={cn('text-xs', financeStatusTone[inv.status] ?? '')}
                          >
                            {formatFinanceStatus(inv.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {formatInr(inv.grandTotal)}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                          {formatInr(inv.balanceDue)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </section>

          {(cnQuery.data ?? []).length > 0 && (
            <section className="overflow-hidden rounded-md border border-border bg-card">
              <div className="border-b border-border px-4 py-3">
                <h3 className="text-sm font-semibold text-foreground">Project Credit Notes</h3>
              </div>
              <div className="space-y-2 p-4">
                {(cnQuery.data ?? []).map((cnItem) => (
                  <div
                    key={cnItem.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold tabular-nums">{cnItem.creditNoteNumber}</span> ·
                      Against {cnItem.invoiceNumber} — {cnItem.reason}
                    </div>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatInr(cnItem.totalAmount)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </TabsContent>

        <TabsContent value="receipts" className="space-y-4">
          <section className="overflow-hidden rounded-md border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Project Receipts</h3>
                <p className="text-xs text-muted-foreground">
                  Separate tracking for Cash vs Non-Cash receipts and invoice allocations.
                </p>
              </div>
              {canManageReceipts && (
                <Button size="sm" className="h-8 text-xs" onClick={() => setReceiptOpen(true)}>
                  <Plus className="mr-1.5 size-3.5" />
                  Record Receipt
                </Button>
              )}
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                  <TableRow>
                    <TableHead className="px-3 py-2 text-xs">Receipt #</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Bucket / Method</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">Amount</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">Unallocated</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(rcpQuery.data?.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="px-3 py-8 text-center text-xs text-muted-foreground">
                        <span>No receipts recorded for this project yet.</span>
                      </TableCell>
                    </TableRow>
                  ) : (
                    (rcpQuery.data?.items ?? []).map((r) => (
                      <TableRow key={r.id} className="transition-colors duration-150 hover:bg-muted/40">
                        <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                          {r.receiptNumber}
                          <div className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
                            {r.receiptDate}
                          </div>
                        </TableCell>
                        <TableCell className="px-3 py-2">
                          <Badge
                            variant="outline"
                            className={cn('text-xs', financeStatusTone[r.paymentBucket] ?? '')}
                          >
                            {r.paymentBucket === 'cash' ? 'Cash' : 'Non-Cash'} ·{' '}
                            {formatFinanceStatus(r.paymentMethod)}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 py-2">
                          <Badge
                            variant="outline"
                            className={cn('text-xs', financeStatusTone[r.status] ?? '')}
                          >
                            {formatFinanceStatus(r.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                          {formatInr(r.amount)}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                          {formatInr(r.unallocatedAmount)}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right">
                          <div className="flex justify-end gap-1.5">
                            {r.status === 'recorded' && canVerifyReceipts && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                disabled={verifyReceiptMutation.isPending}
                                onClick={() => verifyReceiptMutation.mutate(r)}
                              >
                                <CheckCircle2 className="mr-1 size-3" />
                                Verify
                              </Button>
                            )}
                            {r.status === 'verified' &&
                              Number(r.unallocatedAmount) > 0 &&
                              canManageReceipts && (
                                <Button
                                  size="sm"
                                  className="h-7 text-xs"
                                  onClick={() => {
                                    setAllocInputs({});
                                    setAllocReceipt(r);
                                  }}
                                >
                                  <Link2 className="mr-1 size-3" />
                                  Allocate
                                </Button>
                              )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </section>
        </TabsContent>

        <TabsContent value="vendor-bills">
          <section className="overflow-hidden rounded-md border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Linked Vendor Bills</h3>
                <p className="text-xs text-muted-foreground">
                  3-Way matched supplier invoices against project Purchase Orders and GRNs.
                </p>
              </div>
              <Button asChild size="sm" variant="outline" className="h-8 text-xs">
                <Link to="/finance/vendor-bills">
                  <ExternalLink className="mr-1.5 size-3.5" />
                  Manage All Bills
                </Link>
              </Button>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
                  <TableRow>
                    <TableHead className="px-3 py-2 text-xs">Bill #</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Vendor / PO</TableHead>
                    <TableHead className="px-3 py-2 text-xs">3-Way Match</TableHead>
                    <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                    <TableHead className="px-3 py-2 text-right text-xs">Balance Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(billsQuery.data?.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="px-3 py-8 text-center text-xs text-muted-foreground">
                        No vendor bills linked to this project yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    (billsQuery.data?.items ?? []).map((b) => (
                      <TableRow
                        key={b.id}
                        className="cursor-pointer transition-colors duration-150 hover:bg-muted/40"
                        onClick={() => setSelectedBillId(b.id)}
                      >
                        <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                          {b.billEntryNumber}
                        </TableCell>
                        <TableCell className="px-3 py-2 text-xs">
                          {b.vendorName} · <span className="font-mono tabular-nums">{b.poNumber}</span>
                        </TableCell>
                        <TableCell className="px-3 py-2">
                          <Badge
                            variant="outline"
                            className={cn('text-xs', financeStatusTone[b.matchStatus] ?? '')}
                          >
                            {b.matchStatus === 'matched' ? 'Matched' : 'Variance Flagged'}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 py-2">
                          <Badge
                            variant="outline"
                            className={cn('text-xs', financeStatusTone[b.status] ?? '')}
                          >
                            {formatFinanceStatus(b.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                          {formatInr(b.balanceDue)} / {formatInr(b.grandTotal)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </section>
        </TabsContent>
      </Tabs>

      <InvoiceDetailSheet
        invoiceId={selectedInvoiceId}
        onClose={() => setSelectedInvoiceId(null)}
      />
      <VendorBillDetailSheet billId={selectedBillId} onClose={() => setSelectedBillId(null)} />

      {/* Generate Invoice from Milestone / Payment Row Sheet */}
      <Sheet
        open={Boolean(milestoneToBill || paymentRowToBill)}
        onOpenChange={(open) => {
          if (!open) {
            setMilestoneToBill(null);
            setPaymentRowToBill(null);
          }
        }}
      >
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <SheetTitle className="text-base font-semibold">
              {paymentRowToBill ? 'Generate Payment Schedule Invoice' : 'Generate Milestone Invoice'}
            </SheetTitle>
            <SheetDescription className="text-xs">
              {paymentRowToBill
                ? `${paymentRowToBill.title} (${paymentRowToBill.billingPercentage}% · Non-Cash ${formatInr(paymentRowToBill.nonCashAmount)})`
                : `${milestoneToBill?.milestoneNumber} — ${milestoneToBill?.name} (${milestoneToBill?.billingPercentage}% of revised contract value).`}
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Explicit Tax %</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  value={msTaxPct}
                  onChange={(e) => setMsTaxPct(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Retention (INR)</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  value={msRetention}
                  onChange={(e) => setMsRetention(e.target.value)}
                />
              </div>
            </div>
            {Number(msTaxPct) > 0 && (
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Tax Label * (e.g., CGST+SGST 18%)</Label>
                <Input
                  className="h-9 text-xs"
                  placeholder="IGST 18% or CGST 9% + SGST 9%"
                  value={msTaxLabel}
                  onChange={(e) => setMsTaxLabel(e.target.value)}
                />
              </div>
            )}
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => {
                setMilestoneToBill(null);
                setPaymentRowToBill(null);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                (Number(msTaxPct) > 0 && !msTaxLabel.trim()) || genMilestoneInvMutation.isPending
              }
              onClick={() => genMilestoneInvMutation.mutate()}
            >
              {genMilestoneInvMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Create Draft Invoice
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Add / Edit Payment Stage Sheet */}
      <Sheet open={scheduleSheetOpen} onOpenChange={setScheduleSheetOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <SheetTitle className="text-base font-semibold">
              {editingScheduleRow ? 'Edit Payment Stage' : 'Add Payment Stage'}
            </SheetTitle>
            <SheetDescription className="text-xs">
              Configure payment percentage and unlock trigger without modifying execution durations.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Title *</Label>
              <Input className="h-9 text-sm" value={pmTitle} onChange={(e) => setPmTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Billing % *</Label>
              <Input
                type="number"
                step="0.01"
                className="h-9 font-mono text-sm tabular-nums"
                value={pmPct}
                onChange={(e) => setPmPct(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">When to Bill</Label>
              <Select
                value={pmTriggerType}
                onValueChange={(v) => setPmTriggerType(v as PaymentTriggerType)}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="on_project_start" className="text-xs">On Project Start</SelectItem>
                  <SelectItem value="on_gate_verified" className="text-xs">On Gate Verified</SelectItem>
                  <SelectItem value="on_milestone_complete" className="text-xs">On Execution Milestone Complete</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {pmTriggerType === 'on_gate_verified' && (
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Required Verification Gate</Label>
                <Select
                  value={pmGateType}
                  onValueChange={(v) => setPmGateType(v as PaymentTriggerGateCode)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pod_delivery" className="text-xs">All Materials Delivered (POD)</SelectItem>
                    <SelectItem value="noc_accepted" className="text-xs">Fire NOC Accepted</SelectItem>
                    <SelectItem value="handover_certified" className="text-xs">Operational Handover Certified</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {pmTriggerType === 'on_milestone_complete' && (
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Linked Execution Milestone</Label>
                <SearchableSelect
                  value={pmLinkedMsId}
                  onValueChange={setPmLinkedMsId}
                  placeholder="Select milestone..."
                  searchPlaceholder="Search milestone..."
                  options={[
                    { value: 'none', label: 'Select milestone...' },
                    ...(executionMilestonesQuery.data ?? []).map((m) => ({
                      value: m.id,
                      label: `${m.milestoneNumber} — ${m.name}`,
                      meta: m.targetDate,
                    })),
                  ]}
                  triggerClassName="h-9 text-xs"
                />
              </div>
            )}
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
            <Button variant="outline" size="sm" className="h-9 text-xs" onClick={() => setScheduleSheetOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={!pmTitle.trim() || saveScheduleRowMutation.isPending}
              onClick={() => saveScheduleRowMutation.mutate()}
            >
              {saveScheduleRowMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Save Stage
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Record Project Receipt Sheet */}
      <Sheet open={receiptOpen} onOpenChange={setReceiptOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">Record Project Receipt</SheetTitle>
            <SheetDescription className="text-xs">
              Record a Cash or Non-Cash customer payment for this project.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Payment Method</Label>
                <Select
                  value={rcpMethod}
                  onValueChange={(v) => setRcpMethod(v as PaymentMethod)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bank_transfer" className="text-xs">
                      Bank Transfer
                    </SelectItem>
                    <SelectItem value="cheque" className="text-xs">
                      Cheque
                    </SelectItem>
                    <SelectItem value="upi" className="text-xs">
                      UPI
                    </SelectItem>
                    <SelectItem value="cash" className="text-xs">
                      Cash
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Receipt Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={rcpDate}
                  onChange={(e) => setRcpDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Amount (INR) *</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={rcpAmount}
                  onChange={(e) => setRcpAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">UTR / Cheque Ref</Label>
                <Input
                  className="h-9 font-mono text-xs"
                  value={rcpRef}
                  onChange={(e) => setRcpRef(e.target.value)}
                />
              </div>
            </div>
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReceiptOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 text-xs"
              disabled={!rcpAmount || Number(rcpAmount) <= 0 || createReceiptMutation.isPending}
              onClick={() => createReceiptMutation.mutate()}
            >
              {createReceiptMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Record Receipt
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Project Receipt Allocation Sheet */}
      <Sheet open={Boolean(allocReceipt)} onOpenChange={(open) => !open && setAllocReceipt(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Allocate {allocReceipt?.receiptNumber}
            </SheetTitle>
            <SheetDescription className="text-xs">
              Unallocated balance: {formatInr(allocReceipt?.unallocatedAmount)}
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
            {openProjectInvoices.length === 0 ? (
              <p className="rounded-md border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
                No unpaid issued invoices on this project right now.
              </p>
            ) : (
              openProjectInvoices.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-3 rounded-md border border-border p-3"
                >
                  <div className="text-xs">
                    <p className="font-mono font-semibold tabular-nums">{inv.invoiceNumber}</p>
                    <p className="font-mono text-xs text-muted-foreground tabular-nums">
                      Due: {formatInr(inv.balanceDue)}
                    </p>
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    className="h-9 w-32 text-right font-mono text-xs tabular-nums"
                    placeholder="0.00"
                    value={allocInputs[inv.id] ?? ''}
                    onChange={(e) =>
                      setAllocInputs((prev) => ({ ...prev, [inv.id]: e.target.value }))
                    }
                  />
                </div>
              ))
            )}
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setAllocReceipt(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                allocateMutation.isPending ||
                Object.values(allocInputs).every((v) => !v || Number(v) <= 0)
              }
              onClick={() => allocateMutation.mutate()}
            >
              {allocateMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Apply Allocations
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
