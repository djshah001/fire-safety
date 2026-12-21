import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Wrench } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  amcContractsQuery,
  amcTicketsQuery,
  createAmcTicket,
  type AmcTicketItem,
  type AmcTicketPriority,
  type AmcTicketStatus,
} from '@/api/amc';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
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
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useHotkeys } from '@/hooks/useHotkeys';
import { cn } from '@/lib/utils';
import {
  amcPriorityTone,
  amcStatusTone,
  formatAmcLabel,
  getTicketSlaBadge,
} from './amcFormat';
import { AmcModuleNav } from './AmcModuleNav';

type Sort = 'reportedAt' | 'ticketNumber' | 'priority' | 'status';

export function AmcTicketsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const userQuery = useQuery(currentUserQuery);
  const canManage =
    userQuery.data?.permissions.includes('system.access.all') ||
    userQuery.data?.permissions.includes('amc.ticket.manage');

  const page = Number(params.get('page') ?? 1) || 1;
  const search = params.get('search') ?? '';
  const status = (params.get('status') ?? undefined) as
    | AmcTicketStatus
    | undefined;
  const priority = (params.get('priority') ?? undefined) as
    | AmcTicketPriority
    | undefined;
  const sort = (params.get('sort') as Sort | null) ?? 'reportedAt';
  const direction = (params.get('direction') === 'asc' ? 'asc' : 'desc') as
    | 'asc'
    | 'desc';

  const [createOpen, setCreateOpen] = useState(false);
  const [contractId, setContractId] = useState('');
  const [contractSearch, setContractSearch] = useState('');
  const [debouncedContractSearch, setDebouncedContractSearch] = useState('');
  const [ticketPriority, setTicketPriority] =
    useState<AmcTicketPriority>('high');
  const [reportedByName, setReportedByName] = useState('');
  const [issueDescription, setIssueDescription] = useState('');

  useEffect(() => {
    const handle = window.setTimeout(
      () => setDebouncedContractSearch(contractSearch.trim()),
      250,
    );
    return () => window.clearTimeout(handle);
  }, [contractSearch]);

  const ticketsQuery = useQuery(
    amcTicketsQuery({
      page,
      limit: 25,
      sort,
      direction,
      search: search || undefined,
      status,
      priority,
    }),
  );

  const activeContractsQuery = useQuery({
    ...amcContractsQuery({
      status: 'active',
      limit: 25,
      search: debouncedContractSearch || undefined,
    }),
    enabled: createOpen,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createAmcTicket({
        amcContractId: contractId,
        priority: ticketPriority,
        reportedByName,
        issueDescription,
      }),
    onSuccess: (ticket) => {
      queryClient.invalidateQueries({ queryKey: ['amc'] });
      toast.success(`Logged breakdown ticket ${ticket.ticketNumber}.`);
      setCreateOpen(false);
      setContractId('');
      setContractSearch('');
      setReportedByName('');
      setIssueDescription('');
      navigate(`/amc/contracts/${ticket.amcContractId}?tab=tickets`);
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not create breakdown ticket.'));
    },
  });

  useHotkeys({ f: () => searchInputRef.current?.focus() });

  const updateParams = (
    next: Record<string, string | undefined>,
    resetPage = true,
  ) => {
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (!v || v === 'all') merged.delete(k);
      else merged.set(k, v);
    }
    if (resetPage) merged.delete('page');
    setParams(merged);
  };

  const activeChips: ActiveFilterChip[] = [
    ...(status
      ? [
          {
            key: 'status',
            label: `Status: ${formatAmcLabel(status)}`,
            onRemove: () => updateParams({ status: undefined }),
          },
        ]
      : []),
    ...(priority
      ? [
          {
            key: 'priority',
            label: `Priority: ${formatAmcLabel(priority)}`,
            onRemove: () => updateParams({ priority: undefined }),
          },
        ]
      : []),
  ];

  const columns: ServerColumn<AmcTicketItem, Sort>[] = [
    {
      key: 'ticketNumber',
      label: 'Ticket',
      sort: 'ticketNumber',
      cell: (item) => (
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-semibold">
              {item.ticketNumber}
            </span>
            <Badge variant="outline" className="font-mono text-xs">
              {item.amcNumber}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {item.customerName} · {item.siteName}
          </p>
        </div>
      ),
    },
    {
      key: 'issue',
      label: 'Issue & Asset',
      cell: (item) => (
        <div className="max-w-sm space-y-0.5">
          <p className="truncate text-xs font-medium">{item.issueDescription}</p>
          <p className="text-xs text-muted-foreground">
            Reported by {item.reportedByName}
            {item.assetName ? ` · ${item.assetName}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'priority',
      label: 'Priority & SLA',
      sort: 'priority',
      cell: (item) => {
        const sla = getTicketSlaBadge(item);
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className={cn(
                'text-xs font-medium',
                amcPriorityTone[item.priority] ?? '',
              )}
            >
              {formatAmcLabel(item.priority)}
            </Badge>
            {sla && (
              <Badge
                variant="outline"
                className={cn('font-mono text-xs', sla.tone)}
              >
                {sla.label}
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      key: 'technician',
      label: 'Assigned',
      cell: (item) => (
        <span className="text-xs">
          {item.technicianName ?? (
            <span className="text-muted-foreground">Unassigned</span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      sort: 'status',
      cell: (item) => (
        <Badge
          variant="outline"
          className={cn(
            'text-xs font-medium',
            amcStatusTone[item.status] ?? '',
          )}
        >
          {formatAmcLabel(item.status)}
        </Badge>
      ),
    },
  ];

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            Breakdown &amp; Service Tickets
          </h1>
          <p className="text-xs text-muted-foreground">
            Reactive emergency breakdowns, SLA countdowns, fault diagnosis,
            spare parts replacements, and customer sign-offs.
          </p>
        </div>
        {canManage && (
          <Button
            size="sm"
            className="h-9 gap-1.5 text-xs"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="size-3.5" />
            Log Breakdown Ticket
          </Button>
        )}
      </div>

      <AmcModuleNav active="tickets" />

      <ListToolbar
        search={search}
        searchInputRef={searchInputRef}
        searchPlaceholder="Search ticket number, issue, AMC, or customer..."
        onSearch={(value) => updateParams({ search: value || undefined })}
        activeFilters={activeChips.length}
        activeChips={activeChips}
        onClear={() =>
          updateParams({
            search: undefined,
            status: undefined,
            priority: undefined,
          })
        }
        quickFilters={
          <div className="flex flex-wrap items-center gap-1">
            {[
              { label: 'All', value: undefined },
              { label: 'Open', value: 'open' as AmcTicketStatus },
              { label: 'Assigned', value: 'assigned' as AmcTicketStatus },
              { label: 'In Progress', value: 'in_progress' as AmcTicketStatus },
              { label: 'Resolved', value: 'resolved' as AmcTicketStatus },
              { label: 'Closed', value: 'closed' as AmcTicketStatus },
            ].map((item) => (
              <Button
                key={item.label}
                type="button"
                size="sm"
                variant={status === item.value ? 'secondary' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() => updateParams({ status: item.value })}
              >
                {item.label}
              </Button>
            ))}
          </div>
        }
      >
        <div className="space-y-1.5">
          <Label className="text-xs font-semibold">Priority</Label>
          <Select
            value={priority ?? 'all'}
            onValueChange={(v) => updateParams({ priority: v })}
          >
            <SelectTrigger className="h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">
                All priorities
              </SelectItem>
              <SelectItem value="critical" className="text-xs">
                Critical
              </SelectItem>
              <SelectItem value="high" className="text-xs">
                High
              </SelectItem>
              <SelectItem value="medium" className="text-xs">
                Medium
              </SelectItem>
              <SelectItem value="low" className="text-xs">
                Low
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </ListToolbar>

      {ticketsQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            {getApiErrorMessage(ticketsQuery.error, 'Could not load tickets.')}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <Wrench className="size-4 text-primary" />
              Service Tickets
            </CardTitle>
            <CardDescription className="text-xs">
              {ticketsQuery.data?.total ?? 0} tickets matching filters
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-xs">
            Page {page}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          <ServerDataTable
            columns={columns}
            rows={ticketsQuery.data?.items ?? []}
            rowKey={(item) => item.id}
            total={ticketsQuery.data?.total ?? 0}
            page={page}
            pageSize={25}
            sort={sort}
            direction={direction}
            loading={ticketsQuery.isLoading}
            onSort={(col, dir) =>
              updateParams({ sort: col, direction: dir }, false)
            }
            onPageChange={(nextPage) =>
              updateParams({ page: String(nextPage) }, false)
            }
            onPageSizeChange={() => {}}
            onRowClick={(item) =>
              navigate(`/amc/contracts/${item.amcContractId}?tab=tickets`)
            }
            empty={
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <Wrench className="size-8 text-muted-foreground/60" />
                <p className="text-sm font-semibold">No service tickets found</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Log a breakdown call or open an AMC workspace to manage site
                  complaints.
                </p>
              </div>
            }
          />
        </CardContent>
      </Card>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" size="md">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Wrench className="size-4 text-primary" />
              Log AMC Breakdown Ticket
            </SheetTitle>
            <SheetDescription>
              Search and select any active AMC contract to log a reactive
              service complaint with automatic SLA tracking.
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Filter Active AMC Contracts
              </Label>
              <Input
                className="h-9 text-xs"
                placeholder="Type AMC number, customer, or site to search server..."
                value={contractSearch}
                onChange={(e) => setContractSearch(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">AMC Contract *</Label>
              <SearchableSelect
                value={contractId}
                onValueChange={setContractId}
                options={(activeContractsQuery.data?.items ?? []).map((c) => ({
                  value: c.id,
                  label: `${c.amcNumber} — ${c.customerName} (${c.siteName})`,
                }))}
                placeholder={
                  activeContractsQuery.isFetching
                    ? 'Searching active contracts...'
                    : 'Select active AMC contract...'
                }
                searchPlaceholder="Narrow loaded results..."
                triggerClassName="h-9 text-xs"
              />
              <p className="text-xs text-muted-foreground">
                Showing {activeContractsQuery.data?.items.length ?? 0} of{' '}
                {activeContractsQuery.data?.total ?? 0} matching active
                contracts.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Priority</Label>
                <Select
                  value={ticketPriority}
                  onValueChange={(v) =>
                    setTicketPriority(v as AmcTicketPriority)
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="critical" className="text-xs">
                      Critical (2h resp / 8h res)
                    </SelectItem>
                    <SelectItem value="high" className="text-xs">
                      High (4h resp / 24h res)
                    </SelectItem>
                    <SelectItem value="medium" className="text-xs">
                      Medium (8h resp / 48h res)
                    </SelectItem>
                    <SelectItem value="low" className="text-xs">
                      Low (24h resp / 96h res)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Reported By (Client Contact) *
                </Label>
                <Input
                  className="h-9 text-xs"
                  placeholder="Facility manager name"
                  value={reportedByName}
                  onChange={(e) => setReportedByName(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Issue Description *
              </Label>
              <Textarea
                rows={4}
                className="text-xs"
                placeholder="Jockey pump pressure drop, zone 2 fault beep..."
                value={issueDescription}
                onChange={(e) => setIssueDescription(e.target.value)}
              />
            </div>

            {createMutation.isError && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">
                  {getApiErrorMessage(
                    createMutation.error,
                    'Could not create breakdown ticket.',
                  )}
                </AlertDescription>
              </Alert>
            )}
          </SheetBody>

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                createMutation.isPending ||
                !contractId ||
                reportedByName.trim().length < 2 ||
                issueDescription.trim().length < 5
              }
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Log Ticket
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </main>
  );
}
