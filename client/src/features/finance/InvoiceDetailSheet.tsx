import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, FilePlus2, Loader2, ReceiptText } from 'lucide-react';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  approveAndIssueInvoice,
  createCreditNote,
  creditNotePdfUrl,
  invoiceDetailQuery,
  invoicePdfUrl,
  issueCreditNote,
} from '@/api/finance';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { cn } from '@/lib/utils';
import { financeStatusTone, formatFinanceStatus, formatInr } from './financeFormat';

export function InvoiceDetailSheet({
  invoiceId,
  onClose,
}: {
  invoiceId: string | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const permissions = userQuery.data?.permissions ?? [];
  const canApproveInvoice =
    permissions.includes('system.access.all') ||
    permissions.includes('finance.invoice.approve');
  const canManageInvoice =
    permissions.includes('system.access.all') ||
    permissions.includes('finance.invoice.manage');

  const detailQuery = useQuery(invoiceDetailQuery(invoiceId ?? '', Boolean(invoiceId)));
  const invoice = detailQuery.data;

  const [cnOpen, setCnOpen] = useState(false);
  const [cnDate, setCnDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [cnSubtotal, setCnSubtotal] = useState('');
  const [cnTaxAmount, setCnTaxAmount] = useState('0.00');
  const [cnReason, setCnReason] = useState('');
  const [issueCnNow, setIssueCnNow] = useState(false);

  const invalidateFinance = () => {
    queryClient.invalidateQueries({ queryKey: ['finance'] });
    queryClient.invalidateQueries({ queryKey: ['projects'] });
  };

  const issueMutation = useMutation({
    mutationFn: () => approveAndIssueInvoice(invoice!.id, invoice!.rowVersion),
    onSuccess: (updated) => {
      toast.success(`Invoice ${updated.invoiceNumber} issued with immutable PDF`);
      invalidateFinance();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to issue invoice'));
    },
  });

  const createCnMutation = useMutation({
    mutationFn: () =>
      createCreditNote({
        invoiceId: invoice!.id,
        creditDate: cnDate,
        reason: cnReason.trim(),
        subtotal: cnSubtotal,
        taxAmount: cnTaxAmount || '0.00',
        issueImmediately: issueCnNow,
      }),
    onSuccess: (cn) => {
      toast.success(
        cn.status === 'issued'
          ? `Credit Note ${cn.creditNoteNumber} issued`
          : `Draft Credit Note ${cn.creditNoteNumber} saved`,
      );
      setCnOpen(false);
      setCnSubtotal('');
      setCnTaxAmount('0.00');
      setCnReason('');
      setIssueCnNow(false);
      invalidateFinance();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to create credit note'));
    },
  });

  const issueCnMutation = useMutation({
    mutationFn: ({ id, rowVersion }: { id: string; rowVersion: number }) =>
      issueCreditNote(id, rowVersion),
    onSuccess: (cn) => {
      toast.success(`Credit Note ${cn.creditNoteNumber} issued`);
      invalidateFinance();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to issue credit note'));
    },
  });

  return (
    <>
      <Sheet open={Boolean(invoiceId)} onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <div>
                <SheetTitle className="flex items-center gap-2 text-base font-semibold">
                  <ReceiptText className="size-4 text-primary" />
                  <span className="font-mono">
                    {invoice?.invoiceNumber ?? 'Loading Invoice...'}
                  </span>
                </SheetTitle>
                <SheetDescription className="text-xs">
                  {invoice
                    ? `${invoice.projectNumber} · ${invoice.customerDisplayName}`
                    : 'Fetching customer invoice breakdown'}
                </SheetDescription>
              </div>
              {invoice && (
                <Badge
                  variant="outline"
                  className={cn(
                    'text-[11px] font-medium',
                    financeStatusTone[invoice.status] ?? '',
                  )}
                >
                  {formatFinanceStatus(invoice.status)}
                </Badge>
              )}
            </div>
          </SheetHeader>

          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {detailQuery.isPending && (
              <div className="space-y-3">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-44 w-full" />
              </div>
            )}

            {detailQuery.isError && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">
                  {getApiErrorMessage(detailQuery.error, 'Unable to load invoice details.')}
                </AlertDescription>
              </Alert>
            )}

            {invoice && (
              <>
                <Alert className="border-amber-500/30 bg-amber-500/5">
                  <AlertTitle className="text-xs font-semibold">
                    Provisional / Demo Series Notice
                  </AlertTitle>
                  <AlertDescription className="text-xs">
                    Official company GST invoice numbering and tax templates remain pending
                    confirmation. Issued invoices remain immutable; corrections use Credit Notes.
                  </AlertDescription>
                </Alert>

                <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3.5 sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] text-muted-foreground">Invoice Date</p>
                    <p className="font-mono text-xs font-semibold tabular-nums">
                      {invoice.invoiceDate}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Due Date</p>
                    <p className="font-mono text-xs font-semibold tabular-nums">
                      {invoice.dueDate}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Grand Total</p>
                    <p className="font-mono text-xs font-semibold tabular-nums">
                      {formatInr(invoice.grandTotal)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Balance Due</p>
                    <p className="font-mono text-xs font-semibold tabular-nums text-primary">
                      {formatInr(invoice.balanceDue)}
                    </p>
                  </div>
                </div>

                {/* Line Items */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Invoice Lines ({invoice.lines.length})
                  </h4>
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader className="bg-muted/40">
                        <TableRow>
                          <TableHead className="w-10 text-xs">#</TableHead>
                          <TableHead className="text-xs">Description</TableHead>
                          <TableHead className="text-right text-xs">Qty</TableHead>
                          <TableHead className="text-right text-xs">Rate</TableHead>
                          <TableHead className="text-right text-xs">Tax %</TableHead>
                          <TableHead className="text-right text-xs">Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {invoice.lines.map((line) => (
                          <TableRow key={line.id} className="transition-colors duration-150">
                            <TableCell className="py-2 font-mono text-xs text-muted-foreground">
                              {line.lineNumber}
                            </TableCell>
                            <TableCell className="py-2 text-xs">
                              <p className="font-medium">{line.description}</p>
                              {line.hsnSacCode && (
                                <p className="font-mono text-[11px] text-muted-foreground">
                                  HSN/SAC: {line.hsnSacCode}
                                </p>
                              )}
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {Number(line.quantity).toFixed(2)} {line.unitSymbol}
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {formatInr(line.unitRate)}
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {line.taxPercent}%
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs font-semibold tabular-nums">
                              {formatInr(line.lineTotal)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                {/* Summary Breakdown */}
                <div className="ml-auto max-w-xs space-y-1.5 rounded-md border p-3 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span className="font-mono tabular-nums">{formatInr(invoice.subtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Tax Total</span>
                    <span className="font-mono tabular-nums">{formatInr(invoice.taxAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Retention (Memo)</span>
                    <span className="font-mono tabular-nums">
                      {formatInr(invoice.retentionAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Credit Notes</span>
                    <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      -{formatInr(invoice.creditNoteTotal)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t pt-1.5 font-semibold">
                    <span>Paid to Date</span>
                    <span className="font-mono tabular-nums">{formatInr(invoice.amountPaid)}</span>
                  </div>
                </div>

                {/* Credit Notes */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Credit Notes ({invoice.creditNotes.length})
                    </h4>
                    {canManageInvoice &&
                      (invoice.status === 'issued' || invoice.status === 'partially_paid') &&
                      Number(invoice.balanceDue) > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          onClick={() => setCnOpen(true)}
                        >
                          <FilePlus2 className="mr-1.5 size-3.5" />
                          Raise Credit Note
                        </Button>
                      )}
                  </div>
                  {invoice.creditNotes.length === 0 ? (
                    <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                      No credit notes recorded against this invoice.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {invoice.creditNotes.map((creditNote) => (
                        <div
                          key={creditNote.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2.5 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold">
                                {creditNote.creditNoteNumber}
                              </span>
                              <Badge
                                variant="outline"
                                className={cn(
                                  'text-[10px]',
                                  financeStatusTone[creditNote.status] ?? '',
                                )}
                              >
                                {formatFinanceStatus(creditNote.status)}
                              </Badge>
                            </div>
                            <p className="text-muted-foreground">{creditNote.reason}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold tabular-nums">
                              {formatInr(creditNote.totalAmount)}
                            </span>
                            {creditNote.status === 'draft' && canApproveInvoice && (
                              <Button
                                size="sm"
                                className="h-7 text-xs"
                                disabled={issueCnMutation.isPending}
                                onClick={() =>
                                  issueCnMutation.mutate({
                                    id: creditNote.id,
                                    rowVersion: creditNote.rowVersion,
                                  })
                                }
                              >
                                Issue
                              </Button>
                            )}
                            {creditNote.hasPdf && (
                              <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                                <a
                                  href={creditNotePdfUrl(creditNote.id)}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  <ExternalLink className="mr-1 size-3" />
                                  PDF
                                </a>
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Receipt Allocations */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Receipt Allocations ({invoice.allocations.length})
                  </h4>
                  {invoice.allocations.length === 0 ? (
                    <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                      No verified receipts have been allocated to this invoice yet.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {invoice.allocations.map((a) => (
                        <div
                          key={a.id}
                          className="flex items-center justify-between rounded-md border px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold">{a.receiptNumber}</span>
                            <Badge
                              variant="outline"
                              className={cn('text-[10px]', financeStatusTone[a.paymentBucket] ?? '')}
                            >
                              {a.paymentBucket === 'cash' ? 'Cash' : 'Non-Cash'} ({a.paymentMethod})
                            </Badge>
                            <span className="font-mono text-muted-foreground">{a.receiptDate}</span>
                          </div>
                          <span className="font-mono font-semibold tabular-nums">
                            {formatInr(a.allocatedAmount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <SheetFooter className="shrink-0 flex-row justify-between border-t bg-card px-6 py-3">
            <div className="flex items-center gap-2">
              {invoice?.hasPdf && (
                <Button asChild size="sm" variant="outline" className="h-9 text-xs">
                  <a href={invoicePdfUrl(invoice.id)} target="_blank" rel="noreferrer">
                    <ExternalLink className="mr-1.5 size-3.5" />
                    View Invoice PDF
                  </a>
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="h-9 text-xs" onClick={onClose}>
                Close
              </Button>
              {invoice &&
                canApproveInvoice &&
                (invoice.status === 'draft' || invoice.status === 'pending_approval') && (
                  <Button
                    size="sm"
                    className="h-9 text-xs"
                    disabled={issueMutation.isPending}
                    onClick={() => issueMutation.mutate()}
                  >
                    {issueMutation.isPending ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="mr-1.5 size-3.5" />
                    )}
                    {issueMutation.isPending ? 'Issuing PDF...' : 'Approve & Issue PDF'}
                  </Button>
                )}
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={cnOpen} onOpenChange={setCnOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">Raise Credit Note</DialogTitle>
            <DialogDescription className="text-xs">
              Reduce receivable balance against {invoice?.invoiceNumber} (max:{' '}
              {formatInr(invoice?.balanceDue)}).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Credit Date</Label>
              <Input
                type="date"
                className="h-9 font-mono text-xs"
                value={cnDate}
                onChange={(e) => setCnDate(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Subtotal (INR)</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  placeholder="0.00"
                  value={cnSubtotal}
                  onChange={(e) => setCnSubtotal(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Tax Adjustment (INR)</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  value={cnTaxAmount}
                  onChange={(e) => setCnTaxAmount(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Reason *</Label>
              <Textarea
                rows={3}
                className="text-xs"
                placeholder="Commercial settlement adjustment, return credit, or scope reduction..."
                value={cnReason}
                onChange={(e) => setCnReason(e.target.value)}
              />
            </div>
            {canApproveInvoice && (
              <div className="flex items-center gap-2 pt-1">
                <Checkbox
                  id="issue-cn-now"
                  checked={issueCnNow}
                  onCheckedChange={(checked) => setIssueCnNow(Boolean(checked))}
                />
                <Label htmlFor="issue-cn-now" className="text-xs font-normal">
                  Issue immediately with PDF (requires independent approval or admin override)
                </Label>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCnOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !cnSubtotal || Number(cnSubtotal) < 0 || cnReason.trim().length < 5 || createCnMutation.isPending
              }
              onClick={() => createCnMutation.mutate()}
            >
              {createCnMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createCnMutation.isPending ? 'Saving...' : 'Save Credit Note'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
