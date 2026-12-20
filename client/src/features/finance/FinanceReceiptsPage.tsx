import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  RotateCcw,
  Wallet,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  allocateReceipt,
  createReceipt,
  invoicesQuery,
  receiptEvidenceUrl,
  receiptsQuery,
  reverseReceipt,
  verifyReceipt,
  type CustomerReceipt,
  type PaymentBucket,
  type PaymentMethod,
  type ReceiptStatus,
} from '@/api/finance';
import { projectsQuery } from '@/api/projects';
import { ListToolbar, type ActiveFilterChip } from '@/components/data-table/ListToolbar';
import { ServerDataTable, type ServerColumn } from '@/components/data-table/ServerDataTable';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { SearchableSelect } from '@/components/ui/searchable-select';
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
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useHotkeys } from '@/hooks/useHotkeys';
import { cn } from '@/lib/utils';
import { financeStatusTone, formatFinanceStatus, formatInr } from './financeFormat';

type Sort =
  | 'receiptNumber'
  | 'receiptDate'
  | 'amount'
  | 'unallocatedAmount'
  | 'status'
  | 'createdAt';

const receiptStatuses: ReceiptStatus[] = ['recorded', 'verified', 'reversed'];

export function FinanceReceiptsPage() {
  const [params, setParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const userQuery = useQuery(currentUserQuery);
  const permissions = userQuery.data?.permissions ?? [];
  const canManage =
    permissions.includes('system.access.all') || permissions.includes('finance.receipt.manage');
  const canVerify =
    permissions.includes('system.access.all') || permissions.includes('finance.receipt.verify');

  const [createOpen, setCreateOpen] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [receiptDate, setReceiptDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);

  const [allocatingReceipt, setAllocatingReceipt] = useState<CustomerReceipt | null>(null);
  const [allocByInvoice, setAllocByInvoice] = useState<Record<string, string>>({});
  const [reversingReceipt, setReversingReceipt] = useState<CustomerReceipt | null>(null);
  const [reversalReason, setReversalReason] = useState('');

  useHotkeys({ f: () => searchInputRef.current?.focus() });

  const search = params.get('search') ?? '';
  const paymentBucket =
    params.get('bucket') === 'cash' || params.get('bucket') === 'non_cash'
      ? (params.get('bucket') as PaymentBucket)
      : undefined;
  const status = receiptStatuses.includes(params.get('status') as ReceiptStatus)
    ? (params.get('status') as ReceiptStatus)
    : undefined;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get('pageSize')))
    ? Number(params.get('pageSize'))
    : 20;
  const sort = (
    ['receiptNumber', 'receiptDate', 'amount', 'unallocatedAmount', 'status', 'createdAt'].includes(
      params.get('sort') ?? '',
    )
      ? params.get('sort')
      : 'createdAt'
  ) as Sort;
  const direction = params.get('direction') === 'asc' ? 'asc' : 'desc';

  const query = useQuery(
    receiptsQuery({
      search: search || undefined,
      paymentBucket,
      status,
      page,
      pageSize,
      sort,
      direction,
    }),
  );

  const projectsListQuery = useQuery({
    ...projectsQuery({ page: 1, pageSize: 100, sort: 'projectNumber', direction: 'asc' }),
    enabled: createOpen,
  });

  const openProjectInvoicesQuery = useQuery({
    ...invoicesQuery({
      projectId: allocatingReceipt?.projectId,
      page: 1,
      pageSize: 50,
    }),
    enabled: Boolean(allocatingReceipt),
  });

  const invalidateFinance = () => {
    queryClient.invalidateQueries({ queryKey: ['finance'] });
    queryClient.invalidateQueries({ queryKey: ['projects'] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      createReceipt({
        projectId,
        paymentMethod,
        receiptDate,
        amount,
        referenceNumber,
        notes,
        evidenceFile,
      }),
    onSuccess: (created) => {
      toast.success(
        `Receipt ${created.receiptNumber} (${created.paymentBucket === 'cash' ? 'Cash' : 'Non-Cash'}) recorded`,
      );
      setCreateOpen(false);
      setAmount('');
      setReferenceNumber('');
      setNotes('');
      setEvidenceFile(null);
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to record receipt')),
  });

  const verifyMutation = useMutation({
    mutationFn: (receipt: CustomerReceipt) => verifyReceipt(receipt.id, receipt.rowVersion),
    onSuccess: (verified) => {
      toast.success(`Receipt ${verified.receiptNumber} verified`);
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to verify receipt')),
  });

  const allocateMutation = useMutation({
    mutationFn: () => {
      const allocations = Object.entries(allocByInvoice)
        .filter(([, amt]) => Number(amt) > 0)
        .map(([invoiceId, amt]) => ({ invoiceId, amount: amt }));
      return allocateReceipt(allocatingReceipt!.id, {
        expectedVersion: allocatingReceipt!.rowVersion,
        idempotencyKey: `alloc-${allocatingReceipt!.id}-v${allocatingReceipt!.rowVersion}`,
        allocations,
      });
    },
    onSuccess: (updated) => {
      toast.success(`Receipt ${updated.receiptNumber} allocated`);
      setAllocatingReceipt(null);
      setAllocByInvoice({});
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to allocate receipt')),
  });

  const reverseMutation = useMutation({
    mutationFn: () =>
      reverseReceipt(reversingReceipt!.id, {
        reversalReason: reversalReason.trim(),
        expectedVersion: reversingReceipt!.rowVersion,
      }),
    onSuccess: (reversed) => {
      toast.success(`Receipt ${reversed.receiptNumber} reversed`);
      setReversingReceipt(null);
      setReversalReason('');
      invalidateFinance();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to reverse receipt')),
  });

  const update = (values: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([k, v]) =>
      v === undefined || v === '' || v === 'all' ? next.delete(k) : next.set(k, String(v)),
    );
    if (!('page' in values)) next.delete('page');
    setParams(next, { replace: true });
  };

  const activeChips: ActiveFilterChip[] = [
    paymentBucket
      ? {
          key: 'bucket',
          label: `Method: ${paymentBucket === 'cash' ? 'Cash' : 'Non-Cash'}`,
          onRemove: () => update({ bucket: undefined }),
        }
      : null,
    status
      ? {
          key: 'status',
          label: `Status: ${formatFinanceStatus(status)}`,
          onRemove: () => update({ status: undefined }),
        }
      : null,
  ].filter((c): c is ActiveFilterChip => Boolean(c));

  const eligibleInvoices = (openProjectInvoicesQuery.data?.items ?? []).filter(
    (inv) =>
      (inv.status === 'issued' || inv.status === 'partially_paid') && Number(inv.balanceDue) > 0,
  );

  const columns: Array<ServerColumn<CustomerReceipt, Sort>> = [
    {
      key: 'receiptNumber',
      label: 'Receipt',
      sort: 'receiptNumber',
      className: 'min-w-44',
      cell: (item) => (
        <div className="space-y-0.5">
          <p className="font-mono text-xs font-semibold">{item.receiptNumber}</p>
          <p className="text-[11px] text-muted-foreground">
            {item.projectNumber} · {item.customerName}
          </p>
        </div>
      ),
    },
    {
      key: 'method',
      label: 'Bucket / Method',
      cell: (item) => (
        <div className="space-y-0.5">
          <Badge
            variant="outline"
            className={cn('text-[11px] font-medium', financeStatusTone[item.paymentBucket] ?? '')}
          >
            {item.paymentBucket === 'cash' ? 'Cash' : 'Non-Cash'} ·{' '}
            {formatFinanceStatus(item.paymentMethod)}
          </Badge>
          {item.referenceNumber && (
            <p className="font-mono text-[11px] text-muted-foreground">Ref: {item.referenceNumber}</p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      sort: 'status',
      cell: (item) => (
        <Badge
          variant="outline"
          className={cn('text-[11px] font-medium', financeStatusTone[item.status] ?? '')}
        >
          {formatFinanceStatus(item.status)}
        </Badge>
      ),
    },
    {
      key: 'amount',
      label: 'Amount',
      sort: 'amount',
      className: 'text-right font-mono text-xs tabular-nums',
      cell: (item) => <span className="font-semibold">{formatInr(item.amount)}</span>,
    },
    {
      key: 'unallocatedAmount',
      label: 'Unallocated',
      sort: 'unallocatedAmount',
      className: 'text-right font-mono text-xs tabular-nums',
      cell: (item) => (
        <span
          className={cn(
            Number(item.unallocatedAmount) > 0
              ? 'font-semibold text-amber-600 dark:text-amber-400'
              : 'text-muted-foreground',
          )}
        >
          {formatInr(item.unallocatedAmount)}
        </span>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      className: 'text-right whitespace-nowrap',
      cell: (item) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {item.hasEvidence && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  asChild
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`View evidence for ${item.receiptNumber}`}
                >
                  <a href={receiptEvidenceUrl(item.id)} target="_blank" rel="noreferrer">
                    <ExternalLink className="size-3.5" />
                  </a>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Open Receipt Evidence</TooltipContent>
            </Tooltip>
          )}
          {item.status === 'recorded' && canVerify && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={verifyMutation.isPending}
              onClick={() => verifyMutation.mutate(item)}
            >
              <CheckCircle2 className="mr-1 size-3" />
              Verify
            </Button>
          )}
          {item.status === 'verified' && Number(item.unallocatedAmount) > 0 && canManage && (
            <Button
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                setAllocByInvoice({});
                setAllocatingReceipt(item);
              }}
            >
              <Link2 className="mr-1 size-3" />
              Allocate
            </Button>
          )}
          {item.status !== 'reversed' && canVerify && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Reverse receipt ${item.receiptNumber}`}
                  onClick={() => {
                    setReversalReason('');
                    setReversingReceipt(item);
                  }}
                >
                  <RotateCcw className="size-3.5 text-destructive" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Reverse Receipt</TooltipContent>
            </Tooltip>
          )}
        </div>
      ),
    },
  ];

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Cash & Non-Cash Receipts</h1>
          <p className="text-xs text-muted-foreground">
            Record transparent customer receipts across both Cash and Bank/UPI/Cheque channels and
            allocate against issued invoices.
          </p>
        </div>
        {canManage && (
          <Button size="sm" className="h-9 text-xs" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1.5 size-3.5" />
            Record Receipt
          </Button>
        )}
      </div>

      <ListToolbar
        search={search}
        searchInputRef={searchInputRef}
        searchPlaceholder="Search receipt number, UTR/cheque ref, customer…"
        onSearch={(value) => update({ search: value || undefined })}
        activeFilters={activeChips.length}
        activeChips={activeChips}
        onClear={() => update({ search: undefined, bucket: undefined, status: undefined })}
        quickFilters={
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={!paymentBucket && !status ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() => update({ bucket: undefined, status: undefined })}
            >
              All
            </Button>
            <Button
              type="button"
              size="sm"
              variant={paymentBucket === 'cash' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() => update({ bucket: paymentBucket === 'cash' ? undefined : 'cash' })}
            >
              Cash
            </Button>
            <Button
              type="button"
              size="sm"
              variant={paymentBucket === 'non_cash' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() =>
                update({ bucket: paymentBucket === 'non_cash' ? undefined : 'non_cash' })
              }
            >
              Non-Cash
            </Button>
            <Button
              type="button"
              size="sm"
              variant={status === 'verified' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() => update({ status: status === 'verified' ? undefined : 'verified' })}
            >
              Verified
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs font-semibold">Payment Bucket</Label>
            <Select
              value={paymentBucket ?? 'all'}
              onValueChange={(value) => update({ bucket: value })}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All buckets
                </SelectItem>
                <SelectItem value="cash" className="text-xs">
                  Cash
                </SelectItem>
                <SelectItem value="non_cash" className="text-xs">
                  Non-Cash
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-xs font-semibold">Receipt Status</Label>
            <Select
              value={status ?? 'all'}
              onValueChange={(value) => update({ status: value })}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All statuses
                </SelectItem>
                {receiptStatuses.map((s) => (
                  <SelectItem key={s} value={s} className="text-xs">
                    {formatFinanceStatus(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </ListToolbar>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            {getApiErrorMessage(query.error, 'Could not load receipts.')}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-base font-semibold">Receipts Register</CardTitle>
            <CardDescription className="text-xs tabular-nums">
              {query.data?.total ?? 0} total receipt(s)
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-xs">
            Page {page}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          <ServerDataTable
            columns={columns}
            rows={query.data?.items ?? []}
            rowKey={(item) => item.id}
            total={query.data?.total ?? 0}
            page={page}
            pageSize={pageSize}
            sort={sort}
            direction={direction}
            loading={query.isPending}
            onPageChange={(nextPage) => update({ page: nextPage })}
            onPageSizeChange={(nextSize) => update({ pageSize: nextSize })}
            onSort={(nextSort, nextDir) => update({ sort: nextSort, direction: nextDir })}
            empty={
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <Wallet className="size-8 text-muted-foreground/60" />
                <p className="text-sm font-semibold">No receipts recorded</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Record cash or bank/cheque/UPI customer payments and independently verify them
                  before invoice allocation.
                </p>
              </div>
            }
          />
        </CardContent>
      </Card>

      {/* Create Receipt Sheet */}
      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <SheetTitle className="text-base font-semibold">Record Customer Receipt</SheetTitle>
            <SheetDescription className="text-xs">
              Cash and non-cash collections are tracked openly with independent verification.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Project *</Label>
              <SearchableSelect
                value={projectId}
                onValueChange={setProjectId}
                options={(projectsListQuery.data?.items ?? []).map((p) => ({
                  value: p.id,
                  label: `${p.projectNumber} — ${p.title}`,
                }))}
                placeholder="Select project…"
                searchPlaceholder="Search project number or title…"
                triggerClassName="h-9 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Payment Method *</Label>
                <Select
                  value={paymentMethod}
                  onValueChange={(v) => setPaymentMethod(v as PaymentMethod)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bank_transfer">Bank Transfer (NEFT/RTGS)</SelectItem>
                    <SelectItem value="cheque">Cheque</SelectItem>
                    <SelectItem value="upi">UPI</SelectItem>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="other">Other Non-Cash</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Receipt Date *</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={receiptDate}
                  onChange={(e) => setReceiptDate(e.target.value)}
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
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Reference / UTR / Cheque No</Label>
                <Input
                  className="h-9 font-mono text-xs"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Evidence Attachment (PDF/Image, Optional)</Label>
              <Input
                type="file"
                accept=".pdf,image/jpeg,image/png"
                className="h-9 text-xs"
                onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Notes</Label>
              <Textarea
                rows={3}
                className="text-xs"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={!projectId || !amount || Number(amount) <= 0 || createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              {createMutation.isPending ? 'Recording...' : 'Record Receipt'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Allocate Receipt Sheet */}
      <Sheet
        open={Boolean(allocatingReceipt)}
        onOpenChange={(open) => !open && setAllocatingReceipt(null)}
      >
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <SheetTitle className="text-base font-semibold">
              Allocate {allocatingReceipt?.receiptNumber}
            </SheetTitle>
            <SheetDescription className="text-xs">
              Available to allocate:{' '}
              <span className="font-mono font-semibold text-foreground">
                {formatInr(allocatingReceipt?.unallocatedAmount)}
              </span>{' '}
              (unallocated remainder stays as advance).
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
            {openProjectInvoicesQuery.isPending && (
              <p className="text-xs text-muted-foreground">Loading project invoices…</p>
            )}
            {!openProjectInvoicesQuery.isPending && eligibleInvoices.length === 0 && (
              <p className="rounded-md border border-dashed p-4 text-xs text-muted-foreground">
                No open issued invoices found for this project. Unallocated amount remains safely
                recorded as customer advance.
              </p>
            )}
            {eligibleInvoices.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-3 rounded-md border p-3"
              >
                <div className="space-y-0.5 text-xs">
                  <p className="font-mono font-semibold">{inv.invoiceNumber}</p>
                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    Balance Due: {formatInr(inv.balanceDue)}
                  </p>
                </div>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 w-36 text-right font-mono text-xs"
                  placeholder="0.00"
                  value={allocByInvoice[inv.id] ?? ''}
                  onChange={(e) =>
                    setAllocByInvoice((prev) => ({ ...prev, [inv.id]: e.target.value }))
                  }
                />
              </div>
            ))}
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setAllocatingReceipt(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                allocateMutation.isPending ||
                Object.values(allocByInvoice).every((v) => !v || Number(v) <= 0)
              }
              onClick={() => allocateMutation.mutate()}
            >
              {allocateMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Apply Allocations
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Reverse Receipt Dialog */}
      <Dialog
        open={Boolean(reversingReceipt)}
        onOpenChange={(open) => !open && setReversingReceipt(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Reverse Receipt {reversingReceipt?.receiptNumber}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Reversing restores unpaid invoice balances and leaves an immutable audit trail.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label className="text-xs font-semibold">Reversal Reason * (min 5 chars)</Label>
            <Textarea
              rows={3}
              className="text-xs"
              placeholder="Cheque bounced, erroneous bank entry, etc."
              value={reversalReason}
              onChange={(e) => setReversalReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReversingReceipt(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-9 text-xs"
              disabled={reversalReason.trim().length < 5 || reverseMutation.isPending}
              onClick={() => reverseMutation.mutate()}
            >
              {reverseMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Reverse Receipt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
