import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  approveVendorBill,
  recordVendorPayment,
  vendorBillAttachmentUrl,
  vendorBillDetailQuery,
  verifyVendorPayment,
  type PaymentMethod,
} from '@/api/finance';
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

export function VendorBillDetailSheet({
  billId,
  onClose,
}: {
  billId: string | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const permissions = userQuery.data?.permissions ?? [];
  const canApprove =
    permissions.includes('system.access.all') ||
    permissions.includes('finance.vendor_bill.approve');
  const canManage =
    permissions.includes('system.access.all') ||
    permissions.includes('finance.vendor_bill.manage');

  const detailQuery = useQuery(vendorBillDetailQuery(billId ?? '', Boolean(billId)));
  const bill = detailQuery.data;

  const [varianceNotesInput, setVarianceNotesInput] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [payAmount, setPayAmount] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  const invalidateFinance = () => {
    queryClient.invalidateQueries({ queryKey: ['finance'] });
    queryClient.invalidateQueries({ queryKey: ['projects'] });
  };

  const approveMutation = useMutation({
    mutationFn: () =>
      approveVendorBill(bill!.id, {
        varianceNotes: varianceNotesInput.trim() || bill!.varianceNotes || undefined,
        expectedVersion: bill!.rowVersion,
      }),
    onSuccess: (updated) => {
      toast.success(`Vendor Bill ${updated.billEntryNumber} approved`);
      setVarianceNotesInput('');
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to approve vendor bill')),
  });

  const payMutation = useMutation({
    mutationFn: () =>
      recordVendorPayment({
        vendorBillId: bill!.id,
        paymentDate: payDate,
        paymentMethod: payMethod,
        amount: payAmount,
        referenceNumber: payRef,
        notes: payNotes,
      }),
    onSuccess: () => {
      toast.success('Vendor payment recorded; awaiting independent verification');
      setPayOpen(false);
      setPayAmount('');
      setPayRef('');
      setPayNotes('');
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to record vendor payment')),
  });

  const verifyPayMutation = useMutation({
    mutationFn: ({ id, rowVersion }: { id: string; rowVersion: number }) =>
      verifyVendorPayment(id, rowVersion),
    onSuccess: () => {
      toast.success('Vendor payment verified and applied to bill balance');
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to verify payment')),
  });

  return (
    <>
      <Sheet open={Boolean(billId)} onOpenChange={(open) => !open && onClose()}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <div>
                <SheetTitle className="font-mono text-base font-semibold">
                  {bill?.billEntryNumber ?? 'Loading Vendor Bill...'}
                </SheetTitle>
                <SheetDescription className="text-xs">
                  {bill
                    ? `${bill.vendorName} · PO ${bill.poNumber} · Inv #${bill.vendorInvoiceNumber}`
                    : 'Fetching 3-way match comparison'}
                </SheetDescription>
              </div>
              {bill && (
                <div className="flex items-center gap-1.5">
                  <Badge
                    variant="outline"
                    className={cn('text-[11px]', financeStatusTone[bill.matchStatus] ?? '')}
                  >
                    {bill.matchStatus === 'matched' ? '3-Way Matched' : 'Variance Flagged'}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={cn('text-[11px]', financeStatusTone[bill.status] ?? '')}
                  >
                    {formatFinanceStatus(bill.status)}
                  </Badge>
                </div>
              )}
            </div>
          </SheetHeader>

          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {detailQuery.isPending && <Skeleton className="h-44 w-full" />}
            {detailQuery.isError && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">
                  {getApiErrorMessage(detailQuery.error, 'Unable to load vendor bill.')}
                </AlertDescription>
              </Alert>
            )}

            {bill && (
              <>
                {bill.matchStatus === 'variance_flagged' && (
                  <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertTitle className="text-xs font-semibold">
                      3-Way Match Variance Flagged
                    </AlertTitle>
                    <AlertDescription className="text-xs">
                      {bill.varianceNotes ||
                        'Billed quantity exceeds accepted GRN quantity or billed unit rate exceeds PO unit rate.'}
                    </AlertDescription>
                  </Alert>
                )}

                <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3.5 sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] text-muted-foreground">Bill Date</p>
                    <p className="font-mono text-xs font-semibold">{bill.billDate}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Due Date</p>
                    <p className="font-mono text-xs font-semibold">{bill.dueDate}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Grand Total</p>
                    <p className="font-mono text-xs font-semibold tabular-nums">
                      {formatInr(bill.grandTotal)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Balance Due</p>
                    <p className="font-mono text-xs font-semibold tabular-nums text-primary">
                      {formatInr(bill.balanceDue)}
                    </p>
                  </div>
                </div>

                {/* 3-Way Match Line Comparison */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    3-Way Match Lines (PO vs Accepted GRN vs Billed)
                  </h4>
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader className="bg-muted/40">
                        <TableRow>
                          <TableHead className="text-xs">Item</TableHead>
                          <TableHead className="text-right text-xs">Accepted GRN</TableHead>
                          <TableHead className="text-right text-xs">Billed Qty</TableHead>
                          <TableHead className="text-right text-xs">PO Rate</TableHead>
                          <TableHead className="text-right text-xs">Billed Rate</TableHead>
                          <TableHead className="text-right text-xs">Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {bill.lines.map((line) => (
                          <TableRow key={line.id}>
                            <TableCell className="py-2 text-xs font-medium">
                              {line.descriptionSnapshot}
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {Number(line.acceptedGrnQuantity).toFixed(2)}
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {Number(line.billedQuantity).toFixed(2)}
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {formatInr(line.poUnitRate)}
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {formatInr(line.billedUnitRate)}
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

                {(bill.status === 'draft' || bill.status === 'pending_approval') &&
                  canApprove &&
                  bill.matchStatus === 'variance_flagged' && (
                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold">
                        Variance Approval Justification * (required for variance)
                      </Label>
                      <Textarea
                        rows={2}
                        className="text-xs"
                        placeholder="Confirm approved variance notes or supplier adjustment reason..."
                        value={varianceNotesInput}
                        onChange={(e) => setVarianceNotesInput(e.target.value)}
                      />
                    </div>
                  )}

                {/* Vendor Payments */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Vendor Payments ({bill.payments.length})
                    </h4>
                    {canManage &&
                      (bill.status === 'approved' || bill.status === 'partially_paid') &&
                      Number(bill.balanceDue) > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 text-xs"
                          onClick={() => {
                            setPayAmount(bill.balanceDue);
                            setPayOpen(true);
                          }}
                        >
                          <Plus className="mr-1.5 size-3.5" />
                          Record Payment
                        </Button>
                      )}
                  </div>
                  {bill.payments.length === 0 ? (
                    <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                      No payments recorded against this vendor bill yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {bill.payments.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-semibold">{p.paymentNumber}</span>
                              <Badge
                                variant="outline"
                                className={cn('text-[10px]', financeStatusTone[p.status] ?? '')}
                              >
                                {formatFinanceStatus(p.status)}
                              </Badge>
                            </div>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {p.paymentDate} · {formatFinanceStatus(p.paymentMethod)}
                              {p.referenceNumber ? ` · Ref: ${p.referenceNumber}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold tabular-nums">
                              {formatInr(p.amount)}
                            </span>
                            {p.status === 'recorded' && canApprove && (
                              <Button
                                size="sm"
                                className="h-7 text-xs"
                                disabled={verifyPayMutation.isPending}
                                onClick={() =>
                                  verifyPayMutation.mutate({ id: p.id, rowVersion: p.rowVersion })
                                }
                              >
                                Verify
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <SheetFooter className="shrink-0 flex-row justify-between border-t bg-card px-6 py-3">
            <div>
              {bill?.hasAttachment && (
                <Button asChild variant="outline" size="sm" className="h-9 text-xs">
                  <a href={vendorBillAttachmentUrl(bill.id)} target="_blank" rel="noreferrer">
                    <ExternalLink className="mr-1.5 size-3.5" />
                    Vendor Invoice Attachment
                  </a>
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="h-9 text-xs" onClick={onClose}>
                Close
              </Button>
              {bill &&
                canApprove &&
                (bill.status === 'draft' || bill.status === 'pending_approval') && (
                  <Button
                    size="sm"
                    className="h-9 text-xs"
                    disabled={approveMutation.isPending}
                    onClick={() => approveMutation.mutate()}
                  >
                    {approveMutation.isPending ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="mr-1.5 size-3.5" />
                    )}
                    {bill.matchStatus === 'variance_flagged'
                      ? 'Approve with Variance'
                      : 'Approve Vendor Bill'}
                  </Button>
                )}
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">Record Vendor Payment</DialogTitle>
            <DialogDescription className="text-xs">
              Bill {bill?.billEntryNumber} · Remaining balance: {formatInr(bill?.balanceDue)}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Payment Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Method</Label>
                <Select
                  value={payMethod}
                  onValueChange={(v) => setPayMethod(v as PaymentMethod)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                    <SelectItem value="cheque">Cheque</SelectItem>
                    <SelectItem value="upi">UPI</SelectItem>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Amount (INR) *</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">UTR / Cheque Reference</Label>
                <Input
                  className="h-9 font-mono text-xs"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Notes</Label>
              <Textarea
                rows={2}
                className="text-xs"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setPayOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={!payAmount || Number(payAmount) <= 0 || payMutation.isPending}
              onClick={() => payMutation.mutate()}
            >
              {payMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Record Payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
