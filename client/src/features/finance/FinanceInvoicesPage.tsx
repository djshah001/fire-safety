import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Loader2, Plus, ReceiptText } from 'lucide-react';
import { useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  createInvoice,
  invoicePdfUrl,
  invoicesQuery,
  type CustomerInvoiceSummary,
  type InvoiceStatus,
} from '@/api/finance';
import { projectsQuery } from '@/api/projects';
import {
  ListToolbar,
  type ActiveFilterChip,
} from '@/components/data-table/ListToolbar';
import {
  ServerDataTable,
  type ServerColumn,
} from '@/components/data-table/ServerDataTable';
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
import { SearchableSelect } from '@/components/ui/searchable-select';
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
import { InvoiceDetailSheet } from './InvoiceDetailSheet';

type Sort =
  | 'invoiceNumber'
  | 'invoiceDate'
  | 'dueDate'
  | 'grandTotal'
  | 'balanceDue'
  | 'status'
  | 'createdAt';

const invoiceStatuses: InvoiceStatus[] = [
  'draft',
  'pending_approval',
  'issued',
  'partially_paid',
  'paid',
  'cancelled',
];

export function FinanceInvoicesPage() {
  const { invoiceId: routeInvoiceId } = useParams();
  const [params, setParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const userQuery = useQuery(currentUserQuery);
  const canManage =
    userQuery.data?.permissions.includes('system.access.all') ||
    userQuery.data?.permissions.includes('finance.invoice.manage');

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    routeInvoiceId ?? params.get('selectedId') ?? null,
  );
  const [createOpen, setCreateOpen] = useState(false);

  const [projectId, setProjectId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().slice(0, 10);
  });
  const [retentionAmount, setRetentionAmount] = useState('0.00');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitRate, setUnitRate] = useState('');
  const [taxPercent, setTaxPercent] = useState('0.00');
  const [notes, setNotes] = useState('');

  useHotkeys({
    f: () => searchInputRef.current?.focus(),
  });

  const search = params.get('search') ?? '';
  const status = invoiceStatuses.includes(params.get('status') as InvoiceStatus)
    ? (params.get('status') as InvoiceStatus)
    : undefined;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get('pageSize')))
    ? Number(params.get('pageSize'))
    : 20;
  const sort = (
    ['invoiceNumber', 'invoiceDate', 'dueDate', 'grandTotal', 'balanceDue', 'status', 'createdAt'].includes(
      params.get('sort') ?? '',
    )
      ? params.get('sort')
      : 'createdAt'
  ) as Sort;
  const direction = params.get('direction') === 'asc' ? 'asc' : 'desc';

  const query = useQuery(
    invoicesQuery({
      search: search || undefined,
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

  const createMutation = useMutation({
    mutationFn: () =>
      createInvoice({
        projectId,
        invoiceDate,
        dueDate,
        retentionAmount: retentionAmount || '0.00',
        notes: notes.trim() || null,
        lines: [
          {
            description: description.trim(),
            quantity,
            unitSymbol: 'LS',
            unitRate,
            taxPercent: taxPercent || '0.00',
          },
        ],
      }),
    onSuccess: (created) => {
      toast.success(`Draft invoice ${created.invoiceNumber} created`);
      setCreateOpen(false);
      setProjectId('');
      setDescription('');
      setUnitRate('');
      setNotes('');
      queryClient.invalidateQueries({ queryKey: ['finance', 'invoices'] });
      setSelectedInvoiceId(created.id);
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to create invoice'));
    },
  });

  const update = (values: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([k, v]) =>
      v === undefined || v === '' || v === 'all' ? next.delete(k) : next.set(k, String(v)),
    );
    if (!('page' in values)) next.delete('page');
    setParams(next, { replace: true });
  };

  const activeChips: ActiveFilterChip[] = status
    ? [
        {
          key: 'status',
          label: `Status: ${formatFinanceStatus(status)}`,
          onRemove: () => update({ status: undefined }),
        },
      ]
    : [];

  const columns: Array<ServerColumn<CustomerInvoiceSummary, Sort>> = [
    {
      key: 'invoiceNumber',
      label: 'Invoice',
      sort: 'invoiceNumber',
      className: 'min-w-44',
      cell: (item) => (
        <div className="space-y-0.5">
          <p className="font-mono text-xs font-semibold">{item.invoiceNumber}</p>
          <p className="text-[11px] text-muted-foreground">
            {item.projectNumber} · {item.customerName}
          </p>
        </div>
      ),
    },
    {
      key: 'dates',
      label: 'Date / Due',
      sort: 'invoiceDate',
      cell: (item) => (
        <div className="space-y-0.5 font-mono text-xs tabular-nums">
          <p>{item.invoiceDate}</p>
          <p className="text-[11px] text-muted-foreground">Due {item.dueDate}</p>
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
      key: 'grandTotal',
      label: 'Grand Total',
      sort: 'grandTotal',
      className: 'text-right font-mono text-xs tabular-nums',
      cell: (item) => <span className="font-semibold">{formatInr(item.grandTotal)}</span>,
    },
    {
      key: 'balanceDue',
      label: 'Balance Due',
      sort: 'balanceDue',
      className: 'text-right font-mono text-xs tabular-nums',
      cell: (item) => (
        <span
          className={cn(
            'font-semibold',
            Number(item.balanceDue) > 0 ? 'text-primary' : 'text-emerald-600 dark:text-emerald-400',
          )}
        >
          {formatInr(item.balanceDue)}
        </span>
      ),
    },
    {
      key: 'actions',
      label: '',
      className: 'w-14 text-right',
      cell: (item) =>
        item.hasPdf ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="icon-xs"
                aria-label={`View PDF for ${item.invoiceNumber}`}
                onClick={(e) => e.stopPropagation()}
              >
                <a href={invoicePdfUrl(item.id)} target="_blank" rel="noreferrer">
                  <ExternalLink className="size-3.5" />
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Open Invoice PDF</TooltipContent>
          </Tooltip>
        ) : null,
    },
  ];

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Customer Invoices</h1>
          <p className="text-xs text-muted-foreground">
            Issue milestone and direct project invoices, immutable PDFs, and credit notes.
          </p>
        </div>
        {canManage && (
          <Button size="sm" className="h-9 text-xs" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1.5 size-3.5" />
            New Invoice
          </Button>
        )}
      </div>

      <ListToolbar
        search={search}
        searchInputRef={searchInputRef}
        searchPlaceholder="Search invoice number, project, or customer…"
        onSearch={(value) => update({ search: value || undefined })}
        activeFilters={activeChips.length}
        activeChips={activeChips}
        onClear={() => update({ search: undefined, status: undefined })}
        quickFilters={
          <div className="flex flex-wrap items-center gap-1">
            {[
              { label: 'All', value: undefined },
              { label: 'Draft', value: 'draft' as InvoiceStatus },
              { label: 'Issued', value: 'issued' as InvoiceStatus },
              { label: 'Partially Paid', value: 'partially_paid' as InvoiceStatus },
              { label: 'Paid', value: 'paid' as InvoiceStatus },
            ].map((item) => (
              <Button
                key={item.label}
                type="button"
                size="sm"
                variant={status === item.value ? 'secondary' : 'ghost'}
                className="h-7 px-2.5 text-[11px]"
                onClick={() => update({ status: item.value })}
              >
                {item.label}
              </Button>
            ))}
          </div>
        }
      >
        <div className="space-y-2">
          <Label className="text-xs font-semibold">Invoice Status</Label>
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
              {invoiceStatuses.map((s) => (
                <SelectItem key={s} value={s} className="text-xs">
                  {formatFinanceStatus(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </ListToolbar>

      {query.isError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            {getApiErrorMessage(query.error, 'Could not load customer invoices.')}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <div>
            <CardTitle className="text-base font-semibold">Invoice Register</CardTitle>
            <CardDescription className="text-xs tabular-nums">
              {query.data?.total ?? 0} total invoice(s)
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
            onRowClick={(item) => setSelectedInvoiceId(item.id)}
            empty={
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <ReceiptText className="size-8 text-muted-foreground/60" />
                <p className="text-sm font-semibold">No customer invoices found</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Generate an invoice from a completed billable milestone or create a direct invoice.
                </p>
              </div>
            }
          />
        </CardContent>
      </Card>

      <InvoiceDetailSheet
        invoiceId={selectedInvoiceId}
        onClose={() => setSelectedInvoiceId(null)}
      />

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="shrink-0 border-b px-6 py-4">
            <SheetTitle className="text-base font-semibold">Create Customer Invoice</SheetTitle>
            <SheetDescription className="text-xs">
              Configure explicit invoice dates, line rates, and tax percentage (never hardcoded).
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
                <Label className="text-xs font-semibold">Invoice Date *</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Due Date *</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Line Item Description *</Label>
              <Input
                className="h-9 text-xs"
                placeholder="Supply & installation billing tranche..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Quantity *</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Unit Rate (INR) *</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  placeholder="0.00"
                  value={unitRate}
                  onChange={(e) => setUnitRate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Explicit Tax %</Label>
                <Input
                  type="number"
                  step="0.01"
                  className="h-9 font-mono text-xs"
                  value={taxPercent}
                  onChange={(e) => setTaxPercent(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Retention Withheld (INR)</Label>
              <Input
                type="number"
                step="0.01"
                className="h-9 font-mono text-xs"
                value={retentionAmount}
                onChange={(e) => setRetentionAmount(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Notes (Optional)</Label>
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
              disabled={
                !projectId ||
                !description.trim() ||
                !unitRate ||
                Number(quantity) <= 0 ||
                createMutation.isPending
              }
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              {createMutation.isPending ? 'Creating...' : 'Create Draft Invoice'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </main>
  );
}
