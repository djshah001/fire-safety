import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck2, ExternalLink } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  amcVisitPdfUrl,
  amcVisitsQuery,
  type AmcVisitItem,
  type AmcVisitStatus,
} from '@/api/amc';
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useHotkeys } from '@/hooks/useHotkeys';
import { cn } from '@/lib/utils';
import { amcStatusTone, formatAmcLabel } from './amcFormat';

type Sort = 'scheduledDate' | 'visitNumber' | 'status';

export function AmcVisitsPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const page = Number(params.get('page') ?? 1) || 1;
  const search = params.get('search') ?? '';
  const status = (params.get('status') ?? undefined) as
    | AmcVisitStatus
    | undefined;
  const sort = (params.get('sort') as Sort | null) ?? 'scheduledDate';
  const direction = (params.get('direction') === 'desc' ? 'desc' : 'asc') as
    | 'asc'
    | 'desc';

  const visitsQuery = useQuery(
    amcVisitsQuery({
      page,
      limit: 25,
      sort,
      direction,
      search: search || undefined,
      status,
    }),
  );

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

  const activeChips: ActiveFilterChip[] = status
    ? [
        {
          key: 'status',
          label: `Status: ${formatAmcLabel(status)}`,
          onRemove: () => updateParams({ status: undefined }),
        },
      ]
    : [];

  const columns: ServerColumn<AmcVisitItem, Sort>[] = [
    {
      key: 'visitNumber',
      label: 'PM Visit',
      sort: 'visitNumber',
      cell: (item) => (
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-semibold">
              {item.visitNumber}
            </span>
            <Badge variant="outline" className="font-mono text-[10px]">
              {item.amcNumber}
            </Badge>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {item.customerName} · {item.siteName}
          </p>
        </div>
      ),
    },
    {
      key: 'scheduledDate',
      label: 'Schedule / Actual',
      sort: 'scheduledDate',
      cell: (item) => (
        <div className="space-y-0.5 font-mono text-xs tabular-nums">
          <p>{item.scheduledDate}</p>
          {item.actualVisitDate && (
            <p className="text-[11px] text-muted-foreground">
              Executed {item.actualVisitDate}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'technicianName',
      label: 'Assigned Technician',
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
            'text-[11px] font-medium',
            amcStatusTone[item.status] ?? '',
          )}
        >
          {formatAmcLabel(item.status)}
        </Badge>
      ),
    },
    {
      key: 'pdf',
      label: '',
      className: 'w-12 text-right',
      cell: (item) =>
        item.hasPdf ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                asChild
                variant="ghost"
                size="icon-xs"
                aria-label={`Download report for ${item.visitNumber}`}
                onClick={(e) => e.stopPropagation()}
              >
                <a
                  href={amcVisitPdfUrl(item.id)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink className="size-3.5" />
                </a>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Open Service Report PDF</TooltipContent>
          </Tooltip>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">
          Preventive Maintenance Visits
        </h1>
        <p className="text-xs text-muted-foreground">
          Scheduled PM inspections across active AMC contracts. Click any row
          to open the AMC workspace for execution, checklist sign-off, and PDF
          verification.
        </p>
      </div>

      <ListToolbar
        search={search}
        searchInputRef={searchInputRef}
        searchPlaceholder="Search visit number, AMC number, or customer..."
        onSearch={(value) => updateParams({ search: value || undefined })}
        activeFilters={activeChips.length}
        activeChips={activeChips}
        onClear={() => updateParams({ search: undefined, status: undefined })}
        quickFilters={
          <div className="flex flex-wrap items-center gap-1">
            {[
              { label: 'All', value: undefined },
              { label: 'Scheduled', value: 'scheduled' as AmcVisitStatus },
              { label: 'Completed', value: 'completed' as AmcVisitStatus },
              { label: 'Verified', value: 'verified' as AmcVisitStatus },
              { label: 'Missed', value: 'missed' as AmcVisitStatus },
            ].map((item) => (
              <Button
                key={item.label}
                type="button"
                size="sm"
                variant={status === item.value ? 'secondary' : 'ghost'}
                className="h-7 px-2.5 text-[11px]"
                onClick={() => updateParams({ status: item.value })}
              >
                {item.label}
              </Button>
            ))}
          </div>
        }
      />

      {visitsQuery.isError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">
            {getApiErrorMessage(visitsQuery.error, 'Could not load PM visits.')}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <CalendarCheck2 className="size-4 text-primary" />
              PM Schedule Queue
            </CardTitle>
            <CardDescription className="text-xs">
              {visitsQuery.data?.total ?? 0} scheduled or completed visits
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-[11px]">
            Page {page}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          <ServerDataTable
            columns={columns}
            rows={visitsQuery.data?.items ?? []}
            rowKey={(item) => item.id}
            total={visitsQuery.data?.total ?? 0}
            page={page}
            pageSize={25}
            sort={sort}
            direction={direction}
            loading={visitsQuery.isLoading}
            onSort={(col, dir) =>
              updateParams({ sort: col, direction: dir }, false)
            }
            onPageChange={(nextPage) =>
              updateParams({ page: String(nextPage) }, false)
            }
            onPageSizeChange={() => {}}
            onRowClick={(item) =>
              navigate(`/amc/contracts/${item.amcContractId}?tab=visits`)
            }
            empty={
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                <CalendarCheck2 className="size-8 text-muted-foreground/60" />
                <p className="text-sm font-semibold">No PM visits scheduled</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Activate a draft AMC contract to auto-generate PM visits.
                </p>
              </div>
            }
          />
        </CardContent>
      </Card>
    </div>
  );
}
