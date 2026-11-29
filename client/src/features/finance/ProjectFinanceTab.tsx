import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  IndianRupee,
  Link2,
  Loader2,
  Plus,
} from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router-dom';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  allocateReceipt,
  createInvoiceFromMilestone,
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

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [milestoneToBill, setMilestoneToBill] = useState<{
    id: string;
    milestoneNumber: string;
    name: string;
    billingPercentage: string;
  } | null>(null);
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
    mutationFn: () =>
      createInvoiceFromMilestone(milestoneToBill!.id, {
        taxPercent: msTaxPct || '0.00',
        taxLabel: Number(msTaxPct) > 0 ? msTaxLabel.trim() : null,
        retentionAmount: msRetention || '0.00',
      }),
    onSuccess: (created) => {
      toast.success(`Draft invoice ${created.invoiceNumber} generated from milestone`);
      setMilestoneToBill(null);
      setMsTaxPct('0.00');
      setMsTaxLabel('');
      setMsRetention('0.00');
      invalidateFinance();
      setSelectedInvoiceId(created.id);
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to generate milestone invoice')),
  });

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
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-1.5">
                <CardDescription className="text-xs">Revised Contract Value</CardDescription>
                <CardTitle className="font-mono text-lg tabular-nums">
                  {formatInr(pnl.revenue.revisedContractValue)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-[11px] text-muted-foreground tabular-nums">
                Base {formatInr(pnl.revenue.originalContractValue)} + Var{' '}
                {formatInr(pnl.revenue.variationCostDelta)}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1.5">
                <CardDescription className="text-xs">Net Billed & Receivables</CardDescription>
                <CardTitle className="font-mono text-lg tabular-nums">
                  {formatInr(pnl.revenue.netBilled)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-[11px] text-muted-foreground tabular-nums">
                Receivable due: {formatInr(pnl.revenue.outstandingReceivables)}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1.5">
                <CardDescription className="text-xs">Total Collected (Cash + Non-Cash)</CardDescription>
                <CardTitle className="font-mono text-lg tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatInr(pnl.collections.totalCollected)}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5 text-[11px] text-muted-foreground tabular-nums">
                <div className="flex justify-between">
                  <span>Cash: {formatInr(pnl.collections.collectedCash)}</span>
                  <span>Bank: {formatInr(pnl.collections.collectedNonCash)}</span>
                </div>
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div className="bg-amber-500" style={{ width: `${cashSharePct}%` }} />
                  <div className="bg-blue-500" style={{ width: `${nonCashSharePct}%` }} />
                </div>
                {pnl.collections.paymentPlan.cashPercentage && (
                  <p className="text-[10px]">
                    Plan split: {pnl.collections.paymentPlan.cashPercentage}% Cash /{' '}
                    {pnl.collections.paymentPlan.nonCashPercentage}% Non-Cash
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-1.5">
                <CardDescription className="text-xs">Actual Cost & Realized Margin</CardDescription>
                <CardTitle className="font-mono text-lg tabular-nums">
                  {formatInr(pnl.costs.totalActualCost)}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-0.5 text-[11px] text-muted-foreground tabular-nums">
                <p>
                  Realized Margin:{' '}
                  <span
                    className={cn(
                      'font-mono font-semibold',
                      Number(pnl.margins.realizedGrossMargin) >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-destructive',
                    )}
                  >
                    {formatInr(pnl.margins.realizedGrossMargin)} (
                    {pnl.margins.realizedMarginPercent}%)
                  </span>
                </p>
                <p>
                  Bills {formatInr(pnl.costs.approvedVendorBills)} · Stock{' '}
                  {formatInr(pnl.costs.siteConsumedStockValue)} · Exp{' '}
                  {formatInr(pnl.costs.approvedPettyExpenses)}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Billable Milestones Banner */}
          {pnl.billableMilestones.length > 0 && (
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
                      <Badge variant="outline" className="ml-1 font-mono text-[10px]">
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
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Project Invoices</CardTitle>
              <CardDescription className="text-xs">
                Click any row to issue immutable PDF, inspect allocations, or raise a credit note.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="text-xs">Invoice #</TableHead>
                      <TableHead className="text-xs">Date / Due</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-right text-xs">Grand Total</TableHead>
                      <TableHead className="text-right text-xs">Balance Due</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(invQuery.data?.items ?? []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="py-8 text-center text-xs text-muted-foreground">
                          No customer invoices for this project yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      (invQuery.data?.items ?? []).map((inv) => (
                        <TableRow
                          key={inv.id}
                          className="cursor-pointer transition-colors duration-150 hover:bg-muted/30"
                          onClick={() => setSelectedInvoiceId(inv.id)}
                        >
                          <TableCell className="py-2.5 font-mono text-xs font-semibold">
                            {inv.invoiceNumber}
                          </TableCell>
                          <TableCell className="py-2.5 font-mono text-xs tabular-nums">
                            {inv.invoiceDate} / {inv.dueDate}
                          </TableCell>
                          <TableCell className="py-2.5">
                            <Badge
                              variant="outline"
                              className={cn('text-[11px]', financeStatusTone[inv.status] ?? '')}
                            >
                              {formatFinanceStatus(inv.status)}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums">
                            {formatInr(inv.grandTotal)}
                          </TableCell>
                          <TableCell className="py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                            {formatInr(inv.balanceDue)}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {(cnQuery.data ?? []).length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">Project Credit Notes</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {(cnQuery.data ?? []).map((cn) => (
                  <div
                    key={cn.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold">{cn.creditNoteNumber}</span> ·
                      Against {cn.invoiceNumber} — {cn.reason}
                    </div>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatInr(cn.totalAmount)}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="receipts" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="text-sm font-semibold">Project Receipts</CardTitle>
                <CardDescription className="text-xs">
                  Separate tracking for Cash vs Non-Cash receipts and invoice allocations.
                </CardDescription>
              </div>
              {canManageReceipts && (
                <Button size="sm" className="h-8 text-xs" onClick={() => setReceiptOpen(true)}>
                  <Plus className="mr-1.5 size-3.5" />
                  Record Receipt
                </Button>
              )}
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="text-xs">Receipt #</TableHead>
                      <TableHead className="text-xs">Bucket / Method</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-right text-xs">Amount</TableHead>
                      <TableHead className="text-right text-xs">Unallocated</TableHead>
                      <TableHead className="text-right text-xs">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(rcpQuery.data?.items ?? []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="py-8 text-center text-xs text-muted-foreground">
                          No receipts recorded for this project yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      (rcpQuery.data?.items ?? []).map((r) => (
                        <TableRow key={r.id}>
                          <TableCell className="py-2.5 font-mono text-xs font-semibold">
                            {r.receiptNumber}
                            <div className="text-[11px] font-normal text-muted-foreground">
                              {r.receiptDate}
                            </div>
                          </TableCell>
                          <TableCell className="py-2.5">
                            <Badge
                              variant="outline"
                              className={cn('text-[11px]', financeStatusTone[r.paymentBucket] ?? '')}
                            >
                              {r.paymentBucket === 'cash' ? 'Cash' : 'Non-Cash'} ·{' '}
                              {formatFinanceStatus(r.paymentMethod)}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-2.5">
                            <Badge
                              variant="outline"
                              className={cn('text-[11px]', financeStatusTone[r.status] ?? '')}
                            >
                              {formatFinanceStatus(r.status)}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                            {formatInr(r.amount)}
                          </TableCell>
                          <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums">
                            {formatInr(r.unallocatedAmount)}
                          </TableCell>
                          <TableCell className="py-2.5 text-right">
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
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="vendor-bills">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="text-sm font-semibold">Linked Vendor Bills</CardTitle>
                <CardDescription className="text-xs">
                  3-Way matched supplier invoices against project Purchase Orders and GRNs.
                </CardDescription>
              </div>
              <Button asChild size="sm" variant="outline" className="h-8 text-xs">
                <Link to="/finance/vendor-bills">
                  <ExternalLink className="mr-1.5 size-3.5" />
                  Manage All Bills
                </Link>
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="text-xs">Bill #</TableHead>
                      <TableHead className="text-xs">Vendor / PO</TableHead>
                      <TableHead className="text-xs">3-Way Match</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-right text-xs">Balance Due</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(billsQuery.data?.items ?? []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="py-8 text-center text-xs text-muted-foreground">
                          No vendor bills linked to this project yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      (billsQuery.data?.items ?? []).map((b) => (
                        <TableRow
                          key={b.id}
                          className="cursor-pointer transition-colors duration-150 hover:bg-muted/30"
                          onClick={() => setSelectedBillId(b.id)}
                        >
                          <TableCell className="py-2.5 font-mono text-xs font-semibold">
                            {b.billEntryNumber}
                          </TableCell>
                          <TableCell className="py-2.5 text-xs">
                            {b.vendorName} · <span className="font-mono">{b.poNumber}</span>
                          </TableCell>
                          <TableCell className="py-2.5">
                            <Badge
                              variant="outline"
                              className={cn('text-[11px]', financeStatusTone[b.matchStatus] ?? '')}
                            >
                              {b.matchStatus === 'matched' ? 'Matched' : 'Variance Flagged'}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-2.5">
                            <Badge
                              variant="outline"
                              className={cn('text-[11px]', financeStatusTone[b.status] ?? '')}
                            >
                              {formatFinanceStatus(b.status)}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                            {formatInr(b.balanceDue)} / {formatInr(b.grandTotal)}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <InvoiceDetailSheet
        invoiceId={selectedInvoiceId}
        onClose={() => setSelectedInvoiceId(null)}
      />
      <VendorBillDetailSheet billId={selectedBillId} onClose={() => setSelectedBillId(null)} />

      {/* Generate Invoice from Milestone Dialog */}
      <Dialog
        open={Boolean(milestoneToBill)}
        onOpenChange={(open) => !open && setMilestoneToBill(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Generate Milestone Invoice
            </DialogTitle>
            <DialogDescription className="text-xs">
              {milestoneToBill?.milestoneNumber} — {milestoneToBill?.name} (
              {milestoneToBill?.billingPercentage}% of revised contract value).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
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
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setMilestoneToBill(null)}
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
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quick Record Project Receipt Dialog */}
      <Dialog open={receiptOpen} onOpenChange={setReceiptOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">Record Project Receipt</DialogTitle>
            <DialogDescription className="text-xs">
              Record a Cash or Non-Cash customer payment for this project.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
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
                    <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                    <SelectItem value="cheque">Cheque</SelectItem>
                    <SelectItem value="upi">UPI</SelectItem>
                    <SelectItem value="cash">Cash</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Receipt Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={rcpDate}
                  onChange={(e) => setRcpDate(e.target.value)}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Amount (INR) *</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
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
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReceiptOpen(false)}
            >
              Cancel
            </Button>
            <Button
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
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Project Receipt Allocation Sheet */}
      <Sheet open={Boolean(allocReceipt)} onOpenChange={(open) => !open && setAllocReceipt(null)}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <SheetTitle className="text-base font-semibold">
              Allocate {allocReceipt?.receiptNumber}
            </SheetTitle>
            <SheetDescription className="text-xs">
              Unallocated balance: {formatInr(allocReceipt?.unallocatedAmount)}
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
            {openProjectInvoices.length === 0 ? (
              <p className="rounded-md border border-dashed p-4 text-xs text-muted-foreground">
                No unpaid issued invoices on this project right now.
              </p>
            ) : (
              openProjectInvoices.map((inv) => (
                <div
                  key={inv.id}
                  className="flex items-center justify-between gap-3 rounded-md border p-3"
                >
                  <div className="text-xs">
                    <p className="font-mono font-semibold">{inv.invoiceNumber}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      Due: {formatInr(inv.balanceDue)}
                    </p>
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    className="h-9 w-32 text-right font-mono text-xs"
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
