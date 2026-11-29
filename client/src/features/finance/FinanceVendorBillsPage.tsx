import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, Loader2, Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  createVendorBill,
  poMatchingPreviewQuery,
  vendorBillsQuery,
  type VendorBillMatchStatus,
  type VendorBillStatus,
  type VendorBillSummary,
} from '@/api/finance';
import { purchaseOrdersQuery } from '@/api/purchaseOrders';
import { ListToolbar, type ActiveFilterChip } from '@/components/data-table/ListToolbar';
import { ServerDataTable, type ServerColumn } from '@/components/data-table/ServerDataTable';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { useHotkeys } from '@/hooks/useHotkeys';
import { cn } from '@/lib/utils';
import { financeStatusTone, formatFinanceStatus, formatInr } from './financeFormat';
import { VendorBillDetailSheet } from './VendorBillDetailSheet';

type Sort =
  | 'billEntryNumber'
  | 'billDate'
  | 'dueDate'
  | 'grandTotal'
  | 'balanceDue'
  | 'status'
  | 'createdAt';

const billStatuses: VendorBillStatus[] = [
  'draft',
  'pending_approval',
  'approved',
  'partially_paid',
  'paid',
  'cancelled',
];

export function FinanceVendorBillsPage() {
  const [params, setParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const userQuery = useQuery(currentUserQuery);
  const canManage =
    userQuery.data?.permissions.includes('system.access.all') ||
    userQuery.data?.permissions.includes('finance.vendor_bill.manage');

  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [selectedPoId, setSelectedPoId] = useState('');
  const [vendorInvoiceNumber, setVendorInvoiceNumber] = useState('');
  const [billDate, setBillDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [deductionAmount, setDeductionAmount] = useState('0.00');
  const [varianceNotes, setVarianceNotes] = useState('');
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [lineEdits, setLineEdits] = useState<
    Record<string, { billedQuantity: string; billedUnitRate: string; taxPercent: string }>
  >({});

  useHotkeys({ f: () => searchInputRef.current?.focus() });

  const search = params.get('search') ?? '';
  const status = billStatuses.includes(params.get('status') as VendorBillStatus)
    ? (params.get('status') as VendorBillStatus)
    : undefined;
  const matchStatus =
    params.get('matchStatus') === 'matched' || params.get('matchStatus') === 'variance_flagged'
      ? (params.get('matchStatus') as VendorBillMatchStatus)
      : undefined;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get('pageSize')))
    ? Number(params.get('pageSize'))
    : 20;
  const sort = (
    ['billEntryNumber', 'billDate', 'dueDate', 'grandTotal', 'balanceDue', 'status', 'createdAt'].includes(
      params.get('sort') ?? '',
    )
      ? params.get('sort')
      : 'createdAt'
  ) as Sort;
  const direction = params.get('direction') === 'asc' ? 'asc' : 'desc';

  const query = useQuery(
    vendorBillsQuery({
      search: search || undefined,
      status,
      matchStatus,
      page,
      pageSize,
      sort,
      direction,
    }),
  );

  const posListQuery = useQuery({
    ...purchaseOrdersQuery({ page: 1, pageSize: 100, sort: 'poNumber', direction: 'desc' }),
    enabled: createOpen,
  });

  const poPreviewQuery = useQuery(
    poMatchingPreviewQuery(selectedPoId, createOpen && Boolean(selectedPoId)),
  );

  useEffect(() => {
    if (!poPreviewQuery.data) return;
    const next: Record<
      string,
      { billedQuantity: string; billedUnitRate: string; taxPercent: string }
    > = {};
    for (const line of poPreviewQuery.data.lines) {
      next[line.purchaseOrderLineId] = {
        billedQuantity: Number(line.unbilledAcceptedQty) > 0 ? line.unbilledAcceptedQty : '0',
        billedUnitRate: line.poUnitRate,
        taxPercent: line.taxPercent,
      };
    }
    setLineEdits(next);
  }, [poPreviewQuery.data]);

  const createMutation = useMutation({
    mutationFn: () => {
      const lines = Object.entries(lineEdits)
        .filter(([, val]) => Number(val.billedQuantity) > 0)
        .map(([purchaseOrderLineId, val]) => ({
          purchaseOrderLineId,
          billedQuantity: val.billedQuantity,
          billedUnitRate: val.billedUnitRate,
          taxPercent: val.taxPercent || '0.00',
        }));
      return createVendorBill({
        purchaseOrderId: selectedPoId,
        vendorInvoiceNumber: vendorInvoiceNumber.trim(),
        billDate,
        dueDate,
        deductionAmount: deductionAmount || '0.00',
        varianceNotes: varianceNotes.trim() || undefined,
        lines,
        attachmentFile,
      });
    },
    onSuccess: (created) => {
      toast.success(`Vendor Bill ${created.billEntryNumber} created (${created.matchStatus})`);
      setCreateOpen(false);
      setSelectedPoId('');
      setVendorInvoiceNumber('');
      setVarianceNotes('');
      setAttachmentFile(null);
      setLineEdits({});
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      setSelectedBillId(created.id);
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to create vendor bill')),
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
    status
      ? {
          key: 'status',
          label: `Status: ${formatFinanceStatus(status)}`,
          onRemove: () => update({ status: undefined }),
        }
      : null,
    matchStatus
      ? {
          key: 'matchStatus',
          label: `3-Way: ${matchStatus === 'matched' ? 'Matched' : 'Variance Flagged'}`,
          onRemove: () => update({ matchStatus: undefined }),
        }
      : null,
  ].filter((c): c is ActiveFilterChip => Boolean(c));

  const columns: Array<ServerColumn<VendorBillSummary, Sort>> = [
    {
      key: 'billEntryNumber',
      label: 'Bill Entry',
      sort: 'billEntryNumber',
      className: 'min-w-44',
      cell: (item) => (
        <div className="space-y-0.5">
          <p className="font-mono text-xs font-semibold">{item.billEntryNumber}</p>
          <p className="text-[11px] text-muted-foreground">
            {item.vendorName} · PO {item.poNumber}
          </p>
        </div>
      ),
    },
    {
      key: 'vendorInvoiceNumber',
      label: 'Vendor Inv # / Date',
      sort: 'billDate',
      cell: (item) => (
        <div className="space-y-0.5 font-mono text-xs tabular-nums">
          <p>{item.vendorInvoiceNumber}</p>
          <p className="text-[11px] text-muted-foreground">{item.billDate}</p>
        </div>
      ),
    },
    {
      key: 'matchStatus',
      label: '3-Way Match',
      cell: (item) => (
        <Badge
          variant="outline"
          className={cn('text-[11px] font-medium', financeStatusTone[item.matchStatus] ?? '')}
        >
          {item.matchStatus === 'matched' ? 'Matched' : 'Variance Flagged'}
        </Badge>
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
      key: 'balanceDue',
      label: 'Balance Due',
      sort: 'balanceDue',
      className: 'text-right font-mono text-xs tabular-nums',
      cell: (item) => (
        <div className="space-y-0.5">
          <p className="font-semibold">{formatInr(item.balanceDue)}</p>
          <p className="text-[11px] text-muted-foreground">of {formatInr(item.grandTotal)}</p>
        </div>
      ),
    },
  ];

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Vendor Bills (3-Way Match)</h1>
          <p className="text-xs text-muted-foreground">
            Match supplier invoices against Purchase Order rates and accepted GRN deliveries before
            releasing payment.
          </p>
        </div>
        {canManage && (
          <Button size="sm" className="h-9 text-xs" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1.5 size-3.5" />
            Record Vendor Bill
          </Button>
        )}
      </div>

      <ListToolbar
        search={search}
        searchInputRef={searchInputRef}
        searchPlaceholder="Search bill entry, vendor invoice #, PO #, vendor…"
        onSearch={(value) => update({ search: value || undefined })}
        activeFilters={activeChips.length}
        activeChips={activeChips}
        onClear={() =>
          update({ search: undefined, status: undefined, matchStatus: undefined })
        }
        quickFilters={
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              size="sm"
              variant={!status && !matchStatus ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() => update({ status: undefined, matchStatus: undefined })}
            >
              All
            </Button>
            <Button
              type="button"
              size="sm"
              variant={status === 'pending_approval' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() =>
                update({
                  status: status === 'pending_approval' ? undefined : 'pending_approval',
                })
              }
            >
              Pending Approval
            </Button>
            <Button
              type="button"
              size="sm"
              variant={matchStatus === 'variance_flagged' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() =>
                update({
                  matchStatus:
                    matchStatus === 'variance_flagged' ? undefined : 'variance_flagged',
                })
              }
            >
              Variance Flagged
            </Button>
            <Button
              type="button"
              size="sm"
              variant={status === 'approved' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() =>
                update({ status: status === 'approved' ? undefined : 'approved' })
              }
            >
              Approved
            </Button>
            <Button
              type="button"
              size="sm"
              variant={status === 'paid' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() => update({ status: status === 'paid' ? undefined : 'paid' })}
            >
              Paid
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs font-semibold">Bill Status</Label>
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
                {billStatuses.map((s) => (
                  <SelectItem key={s} value={s} className="text-xs">
                    {formatFinanceStatus(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label className="text-xs font-semibold">3-Way Match Status</Label>
            <Select
              value={matchStatus ?? 'all'}
              onValueChange={(value) => update({ matchStatus: value })}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All matches
                </SelectItem>
                <SelectItem value="matched" className="text-xs">
                  Matched
                </SelectItem>
                <SelectItem value="variance_flagged" className="text-xs">
                  Variance Flagged
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </ListToolbar>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            {getApiErrorMessage(query.error, 'Could not load vendor bills.')}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-base font-semibold">Vendor Bills Register</CardTitle>
            <CardDescription className="text-xs tabular-nums">
              {query.data?.total ?? 0} total bill(s)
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
            onRowClick={(item) => setSelectedBillId(item.id)}
            empty={
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <FileSpreadsheet className="size-8 text-muted-foreground/60" />
                <p className="text-sm font-semibold">No vendor bills recorded</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Select an issued Purchase Order to match vendor invoice quantities and rates against
                  accepted Goods Receipts.
                </p>
              </div>
            }
          />
        </CardContent>
      </Card>

      <VendorBillDetailSheet billId={selectedBillId} onClose={() => setSelectedBillId(null)} />

      {/* Record Vendor Bill Sheet */}
      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl">
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <SheetTitle className="text-base font-semibold">
              Record Vendor Bill (3-Way Match)
            </SheetTitle>
            <SheetDescription className="text-xs">
              Compare billed quantity & rate against PO and cumulative accepted GRN deliveries.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Purchase Order *</Label>
              <Select value={selectedPoId} onValueChange={setSelectedPoId}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Select issued/delivered Purchase Order…" />
                </SelectTrigger>
                <SelectContent>
                  {(posListQuery.data?.items ?? [])
                    .filter((po) => !['draft', 'pending_approval', 'cancelled'].includes(po.status))
                    .map((po) => (
                      <SelectItem key={po.id} value={po.id} className="text-xs">
                        {po.poNumber} — {po.vendorName} ({formatInr(po.grandTotal)})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">Vendor Invoice No *</Label>
                <Input
                  className="h-9 font-mono text-xs"
                  placeholder="INV/2026/0012"
                  value={vendorInvoiceNumber}
                  onChange={(e) => setVendorInvoiceNumber(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Bill Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={billDate}
                  onChange={(e) => setBillDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Due Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
            </div>

            {poPreviewQuery.data && (
              <div className="space-y-2">
                <Label className="text-xs font-semibold">
                  PO & GRN Line Matching ({poPreviewQuery.data.lines.length} lines)
                </Label>
                <div className="overflow-x-auto rounded-md border">
                  <Table>
                    <TableHeader className="bg-muted/40">
                      <TableRow>
                        <TableHead className="text-xs">Item</TableHead>
                        <TableHead className="text-right text-xs">Unbilled GRN</TableHead>
                        <TableHead className="text-right text-xs">PO Rate</TableHead>
                        <TableHead className="text-right text-xs">Billed Qty</TableHead>
                        <TableHead className="text-right text-xs">Billed Rate</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {poPreviewQuery.data.lines.map((line) => {
                        const edit = lineEdits[line.purchaseOrderLineId] ?? {
                          billedQuantity: '0',
                          billedUnitRate: line.poUnitRate,
                          taxPercent: line.taxPercent,
                        };
                        return (
                          <TableRow key={line.purchaseOrderLineId}>
                            <TableCell className="py-2 text-xs">
                              <p className="font-medium">{line.itemName}</p>
                              <p className="font-mono text-[11px] text-muted-foreground">
                                {line.itemCode} · {line.unitSymbol}
                              </p>
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {Number(line.unbilledAcceptedQty).toFixed(2)}
                            </TableCell>
                            <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                              {formatInr(line.poUnitRate)}
                            </TableCell>
                            <TableCell className="py-2">
                              <Input
                                type="number"
                                step="0.01"
                                className="ml-auto h-8 w-24 text-right font-mono text-xs"
                                value={edit.billedQuantity}
                                onChange={(e) =>
                                  setLineEdits((prev) => ({
                                    ...prev,
                                    [line.purchaseOrderLineId]: {
                                      ...edit,
                                      billedQuantity: e.target.value,
                                    },
                                  }))
                                }
                              />
                            </TableCell>
                            <TableCell className="py-2">
                              <Input
                                type="number"
                                step="0.01"
                                className="ml-auto h-8 w-24 text-right font-mono text-xs"
                                value={edit.billedUnitRate}
                                onChange={(e) =>
                                  setLineEdits((prev) => ({
                                    ...prev,
                                    [line.purchaseOrderLineId]: {
                                      ...edit,
                                      billedUnitRate: e.target.value,
                                    },
                                  }))
                                }
                              />
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">RTV / Credit Deduction (INR)</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  value={deductionAmount}
                  onChange={(e) => setDeductionAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Vendor Bill Copy (PDF/Image)</Label>
                <Input
                  type="file"
                  accept=".pdf,image/jpeg,image/png"
                  className="h-9 text-xs"
                  onChange={(e) => setAttachmentFile(e.target.files?.[0] ?? null)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Variance / Match Notes</Label>
              <Textarea
                rows={2}
                className="text-xs"
                value={varianceNotes}
                onChange={(e) => setVarianceNotes(e.target.value)}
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
              disabled={
                !selectedPoId ||
                !vendorInvoiceNumber.trim() ||
                Object.values(lineEdits).every((l) => !l.billedQuantity || Number(l.billedQuantity) <= 0) ||
                createMutation.isPending
              }
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Submit Vendor Bill
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </main>
  );
}
