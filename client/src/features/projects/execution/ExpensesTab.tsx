import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Ban, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  cancelExecutionEntity,
  createProjectExpense,
  projectExpensesQuery,
  reviewProjectExpense,
  type ExpensePaymentMode,
  type ExpenseStatus,
  type ProjectExpense,
} from '@/api/execution';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { PrivateProjectFileInput } from '../components/PrivateProjectFileInput';
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';

const expenseStatusBadges: Record<
  ExpenseStatus,
  { label: string; tone: SemanticTone }
> = {
  submitted: { label: 'Submitted', tone: 'progress' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  reimbursed: { label: 'Reimbursed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

const categoryLabels: Record<string, string> = {
  travel: 'Site Travel / Fuel',
  transport: 'Material Transport / Tempo',
  local_purchase: 'Local Hardware Purchase',
  labour_wages: 'Daily Labour / Overtime',
  permits: 'Site Permits / Gate Passes',
  miscellaneous: 'Miscellaneous Site Expense',
};

export function ExpensesTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const expensesQuery = useQuery(projectExpensesQuery(projectId));

  // Dialogs
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState<ProjectExpense | null>(
    null,
  );
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject'>(
    'approve',
  );
  const [reviewNotes, setReviewNotes] = useState('');

  // Form states - Create
  const [category, setCategory] = useState('local_purchase');
  const [paymentMode, setPaymentMode] = useState<ExpensePaymentMode>('petty_cash_advance');
  const [linkedVendorBillId, setLinkedVendorBillId] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(
    new Date().toISOString().split('T')[0]!,
  );
  const [description, setDescription] = useState('');
  const [receiptFileId, setReceiptFileId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ProjectExpense | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [expenseAttemptKey, setExpenseAttemptKey] = useState(() =>
    crypto.randomUUID(),
  );

  const createExpenseMutation = useMutation({
    mutationFn: (input: Parameters<typeof createProjectExpense>[1]) =>
      createProjectExpense(projectId, input),
    onSuccess: () => {
      toast.success('Site expense logged successfully');
      setCreateDialogOpen(false);
      setAmount('');
      setDescription('');
      setPaymentMode('petty_cash_advance');
      setLinkedVendorBillId('');
      setReceiptFileId(null);
      setExpenseAttemptKey(crypto.randomUUID());
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'expenses'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to log expense'));
    },
  });

  const reviewExpenseMutation = useMutation({
    mutationFn: (input: {
      action: 'approve' | 'reject';
      reviewNotes?: string;
    }) => reviewProjectExpense(projectId, selectedExpense!.id, input),
    onSuccess: () => {
      toast.success(
        reviewAction === 'approve' ? 'Expense approved' : 'Expense rejected',
      );
      setReviewDialogOpen(false);
      setReviewNotes('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'expenses'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to review expense'));
    },
  });

  const cancelExpenseMutation = useMutation({
    mutationFn: (input: { expenseId: string; cancellationReason: string }) =>
      cancelExecutionEntity(projectId, 'expenses', input.expenseId, {
        cancellationReason: input.cancellationReason,
      }),
    onSuccess: () => {
      toast.success('Expense cancelled');
      setCancelTarget(null);
      setCancelReason('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'expenses'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to cancel expense'));
    },
  });

  const expenses = expensesQuery.data || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Site Petty Expenses</h2>
          <p className="text-xs text-muted-foreground">
            On-site operational expenses logged by site engineers awaiting
            commercial or project manager verification.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 text-xs"
          onClick={() => setCreateDialogOpen(true)}
        >
          <Plus className="mr-1.5 size-3.5" />
          Log Expense
        </Button>
      </div>

      {expenses.length === 0 ? (
        <div className="rounded-md border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-semibold text-foreground">
            No site expenses recorded
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Site engineers can log local hardware purchases, urgent transport,
            and site permits.
          </p>
          <Button
            size="sm"
            className="mt-4 h-8 text-xs"
            onClick={() => setCreateDialogOpen(true)}
          >
            <Plus className="mr-1.5 size-3.5" />
            Log Expense
          </Button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border bg-card">
          <Table>
            <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
              <TableRow>
                <TableHead className="px-3 py-2 text-xs">Expense #</TableHead>
                <TableHead className="px-3 py-2 text-xs">Date</TableHead>
                <TableHead className="px-3 py-2 text-xs">Category</TableHead>
                <TableHead className="px-3 py-2 text-xs">Amount</TableHead>
                <TableHead className="px-3 py-2 text-xs">Description</TableHead>
                <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                <TableHead className="px-3 py-2 text-xs">Logged By</TableHead>
                <TableHead className="px-3 py-2 text-right text-xs">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {expenses.map((expense) => {
                const badge = expenseStatusBadges[expense.status] || {
                  label: expense.status,
                  tone: 'neutral' as SemanticTone,
                };
                return (
                  <TableRow
                    key={expense.id}
                    className="transition-colors duration-150 hover:bg-muted/40"
                  >
                    <TableCell className="px-3 py-2 font-mono text-xs font-semibold text-primary tabular-nums">
                      {expense.expenseNumber}
                    </TableCell>
                    <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                      {expense.expenseDate}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs">
                      {categoryLabels[expense.category] || expense.category}
                    </TableCell>
                    <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                      ₹
                      {Number(expense.amount).toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                      })}
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate px-3 py-2 text-xs text-muted-foreground">
                      {expense.description}
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className={cn(
                            'rounded-md px-2 py-0.5 text-xs font-medium',
                            SEMANTIC_BADGE_CLASSES[badge.tone],
                          )}
                        >
                          {badge.label}
                        </Badge>
                        {expense.approvalThresholdTier === 'senior_level' && (
                          <Badge
                            variant="outline"
                            className={cn(
                              'rounded-md px-1.5 py-0 text-xs',
                              SEMANTIC_BADGE_CLASSES.attention,
                            )}
                          >
                            Mgmt/Acct Tier
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                      {expense.submittedByName}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {expense.status === 'submitted' && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => {
                                setSelectedExpense(expense);
                                setReviewDialogOpen(true);
                              }}
                            >
                              Review
                            </Button>
                          )}
                          {(expense.status === 'submitted' ||
                            expense.status === 'approved') && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs text-destructive hover:text-destructive"
                              onClick={() => {
                                setCancelTarget(expense);
                                setCancelReason('');
                              }}
                            >
                              <Ban className="mr-1 size-3" />
                              Cancel
                            </Button>
                          )}
                          {expense.status !== 'submitted' &&
                            expense.reviewNotes && (
                              <span className="inline-block max-w-[150px] truncate text-xs text-muted-foreground">
                                {expense.reviewNotes}
                              </span>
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

      {/* Sheet: Log Expense */}
      <Sheet open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Log Site Petty Expense
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record an on-site cash or card expense with receipt details.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Expense Category *
              </Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="local_purchase" className="text-xs">
                    Local Hardware / Consumables
                  </SelectItem>
                  <SelectItem value="transport" className="text-xs">
                    Material Transport / Local Tempo
                  </SelectItem>
                  <SelectItem value="travel" className="text-xs">
                    Site Travel & Conveyance
                  </SelectItem>
                  <SelectItem value="labour_wages" className="text-xs">
                    Daily Labour / Overtime Wages
                  </SelectItem>
                  <SelectItem value="permits" className="text-xs">
                    Site Entry / Work Permits
                  </SelectItem>
                  <SelectItem value="miscellaneous" className="text-xs">
                    Miscellaneous Site Expense
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="exp-amt" className="text-xs font-semibold">
                  Amount (₹) *
                </Label>
                <Input
                  id="exp-amt"
                  type="number"
                  min="1"
                  step="0.01"
                  placeholder="e.g. 1500"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exp-date" className="text-xs font-semibold">
                  Expense Date *
                </Label>
                <Input
                  id="exp-date"
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="exp-desc" className="text-xs font-semibold">
                Description & Purpose *
              </Label>
              <Textarea
                id="exp-desc"
                rows={2}
                className="text-sm"
                placeholder="e.g. Purchased 10 nos fastener anchors and Teflon tape from local hardware shop"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Payment Mode *</Label>
              <Select
                value={paymentMode}
                onValueChange={(v) => setPaymentMode(v as ExpensePaymentMode)}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="petty_cash_advance" className="text-xs">
                    Petty Cash / Imprest Advance
                  </SelectItem>
                  <SelectItem value="employee_reimbursement" className="text-xs">
                    Employee Out-of-Pocket Reimbursement
                  </SelectItem>
                  <SelectItem value="direct_vendor" className="text-xs">
                    Direct Vendor Bill Payment
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {paymentMode === 'direct_vendor' && (
              <div className="space-y-1.5">
                <Label htmlFor="exp-bill-id" className="text-xs font-semibold">
                  Linked Vendor Bill ID *
                </Label>
                <Input
                  id="exp-bill-id"
                  placeholder="Enter Finance Vendor Bill UUID"
                  className="h-9 font-mono text-xs"
                  value={linkedVendorBillId}
                  onChange={(e) => setLinkedVendorBillId(e.target.value)}
                />
              </div>
            )}

            {Number(amount) > 500 && (
              <Alert className="py-2">
                <AlertTriangle className="size-3.5 text-amber-500" />
                <AlertDescription className="text-xs">
                  Receipt upload is required for expenses above ₹500.
                  {Number(amount) > 5000 &&
                    ' Expenses above ₹5,000 require Management or Accountant approval.'}
                </AlertDescription>
              </Alert>
            )}

            <PrivateProjectFileInput
              id="exp-receipt"
              projectId={projectId}
              category="expense_receipt"
              label={
                Number(amount) > 500
                  ? 'Receipt / Bill File *'
                  : 'Receipt / Bill File (Optional)'
              }
              fileId={receiptFileId}
              onFileIdChange={setReceiptFileId}
            />
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCreateDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !amount ||
                Number(amount) <= 0 ||
                !description.trim() ||
                (Number(amount) > 500 && !receiptFileId) ||
                (paymentMode === 'direct_vendor' && !linkedVendorBillId.trim()) ||
                createExpenseMutation.isPending
              }
              onClick={() =>
                createExpenseMutation.mutate({
                  category,
                  amount: Number(amount),
                  expenseDate,
                  description: description.trim(),
                  paymentMode,
                  linkedVendorBillId:
                    paymentMode === 'direct_vendor' && linkedVendorBillId.trim()
                      ? linkedVendorBillId.trim()
                      : null,
                  receiptFileId: receiptFileId || null,
                  idempotencyKey: expenseAttemptKey,
                })
              }
            >
              {createExpenseMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createExpenseMutation.isPending ? 'Saving...' : 'Record Expense'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Dialog: Review Expense */}
      <Dialog open={reviewDialogOpen} onOpenChange={setReviewDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Review Site Expense
            </DialogTitle>
            <DialogDescription className="font-mono text-xs tabular-nums">
              {selectedExpense?.expenseNumber}: ₹{selectedExpense?.amount} (
              {selectedExpense?.category})
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Action</Label>
              <Select
                value={reviewAction}
                onValueChange={(val) =>
                  setReviewAction(val as 'approve' | 'reject')
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="approve" className="text-xs">
                    Approve Expense
                  </SelectItem>
                  <SelectItem value="reject" className="text-xs">
                    Reject Expense
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exp-notes" className="text-xs font-semibold">
                Review Notes (Optional)
              </Label>
              <Textarea
                id="exp-notes"
                rows={2}
                className="text-sm"
                placeholder="Verification comments or billing account notes..."
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReviewDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              variant={reviewAction === 'approve' ? 'default' : 'destructive'}
              disabled={reviewExpenseMutation.isPending}
              onClick={() =>
                reviewExpenseMutation.mutate({
                  action: reviewAction,
                  reviewNotes: reviewNotes.trim() || undefined,
                })
              }
            >
              {reviewExpenseMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {reviewExpenseMutation.isPending ? 'Processing...' : 'Confirm'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Cancel Expense */}
      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => !open && setCancelTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Cancel Site Expense
            </DialogTitle>
            <DialogDescription className="font-mono text-xs tabular-nums">
              {cancelTarget?.expenseNumber}: ₹{cancelTarget?.amount}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="exp-cancel-reason" className="text-xs font-semibold">
              Cancellation Reason * (min 3 chars)
            </Label>
            <Textarea
              id="exp-cancel-reason"
              rows={3}
              className="text-sm"
              placeholder="Explain why this expense entry is cancelled..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCancelTarget(null)}
            >
              Keep
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-9 text-xs"
              disabled={
                cancelReason.trim().length < 3 || cancelExpenseMutation.isPending
              }
              onClick={() =>
                cancelTarget &&
                cancelExpenseMutation.mutate({
                  expenseId: cancelTarget.id,
                  cancellationReason: cancelReason.trim(),
                })
              }
            >
              Confirm Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
