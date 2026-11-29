import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Loader2, Plus, Receipt } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  createProjectExpense,
  projectExpensesQuery,
  reviewProjectExpense,
  type ExpenseStatus,
  type ProjectExpense,
} from '@/api/execution';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { TRANSITION_FAST } from '@/lib/motion';
import { cn } from '@/lib/utils';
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
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(
    new Date().toISOString().split('T')[0]!,
  );
  const [description, setDescription] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');

  const createExpenseMutation = useMutation({
    mutationFn: (input: Parameters<typeof createProjectExpense>[1]) =>
      createProjectExpense(projectId, input),
    onSuccess: () => {
      toast.success('Site expense logged successfully');
      setCreateDialogOpen(false);
      setAmount('');
      setDescription('');
      setReceiptUrl('');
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

  const expenses = expensesQuery.data || [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={TRANSITION_FAST}
      className="space-y-6"
    >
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
        <div className="rounded-xl border-2 border-dashed p-8 text-center">
          <Receipt className="mx-auto mb-2.5 size-8 text-muted-foreground/50" />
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
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="text-xs">Expense #</TableHead>
                  <TableHead className="text-xs">Date</TableHead>
                  <TableHead className="text-xs">Category</TableHead>
                  <TableHead className="text-xs">Amount</TableHead>
                  <TableHead className="text-xs">Description</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs">Logged By</TableHead>
                  <TableHead className="text-right text-xs">Action</TableHead>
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
                      className="transition-colors duration-150 hover:bg-muted/30"
                    >
                      <TableCell className="py-2.5 font-mono text-xs font-semibold text-primary tabular-nums">
                        {expense.expenseNumber}
                      </TableCell>
                      <TableCell className="py-2.5 font-mono text-xs tabular-nums">
                        {expense.expenseDate}
                      </TableCell>
                      <TableCell className="py-2.5 text-xs">
                        {categoryLabels[expense.category] || expense.category}
                      </TableCell>
                      <TableCell className="py-2.5 font-mono text-xs font-semibold tabular-nums">
                        ₹
                        {Number(expense.amount).toLocaleString('en-IN', {
                          minimumFractionDigits: 2,
                        })}
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate py-2.5 text-xs text-muted-foreground">
                        {expense.description}
                      </TableCell>
                      <TableCell className="py-2.5">
                        <Badge
                          variant="outline"
                          className={cn(
                            'px-2 py-0.5 text-[11px] font-medium',
                            SEMANTIC_BADGE_CLASSES[badge.tone],
                          )}
                        >
                          {badge.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-2.5 text-xs text-muted-foreground">
                        {expense.submittedByName}
                      </TableCell>
                      <TableCell className="py-2.5 text-right">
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
                        {expense.status !== 'submitted' &&
                          expense.reviewNotes && (
                            <span className="inline-block max-w-[150px] truncate text-xs text-muted-foreground">
                              {expense.reviewNotes}
                            </span>
                          )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}

      {/* Dialog: Log Expense */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Log Site Petty Expense
            </DialogTitle>
            <DialogDescription className="text-xs">
              Record an on-site cash or card expense with receipt details.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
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
              <Label htmlFor="exp-receipt" className="text-xs font-semibold">
                Receipt Image / Bill URL (Optional)
              </Label>
              <Input
                id="exp-receipt"
                className="h-9 text-sm"
                placeholder="https://... or receipt ref #"
                value={receiptUrl}
                onChange={(e) => setReceiptUrl(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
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
                createExpenseMutation.isPending
              }
              onClick={() =>
                createExpenseMutation.mutate({
                  category,
                  amount: Number(amount),
                  expenseDate,
                  description: description.trim(),
                  receiptFileUrl: receiptUrl.trim() || undefined,
                })
              }
            >
              {createExpenseMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createExpenseMutation.isPending ? 'Saving...' : 'Record Expense'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
    </motion.div>
  );
}
