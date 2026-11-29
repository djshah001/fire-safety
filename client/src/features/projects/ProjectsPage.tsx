import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, FolderKanban, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getApiErrorMessage } from '@/api/client';
import {
  projectsQuery,
  type CommercialState,
  type Project,
  type ProjectStatus,
} from '@/api/projects';
import {
  ListToolbar,
  type ActiveFilterChip,
} from '@/components/data-table/ListToolbar';
import {
  ServerDataTable,
  type ServerColumn,
} from '@/components/data-table/ServerDataTable';
import { StatusBadge } from '@/components/data-table/StatusBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { useHotkeys } from '@/hooks/useHotkeys';

type Sort =
  | 'projectNumber'
  | 'title'
  | 'status'
  | 'startDate'
  | 'targetCompletionDate';

const statuses: ProjectStatus[] = ['started', 'on_hold', 'completed', 'cancelled'];
const activeQuickStatuses: ProjectStatus[] = ['started', 'completed'];
const terminalStatuses: ProjectStatus[] = ['on_hold', 'cancelled'];
const commercialStates: CommercialState[] = [
  'unawarded',
  'quoted',
  'awarded',
  'lost',
  'on_hold',
];

const formatLabel = (value: string) =>
  value.replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase());

export function ProjectsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);

  useHotkeys({
    f: () => {
      searchInputRef.current?.focus();
    },
  });

  const search = params.get('search') ?? '';
  const status = statuses.includes(params.get('status') as ProjectStatus)
    ? (params.get('status') as ProjectStatus)
    : undefined;
  const commercialState = commercialStates.includes(
    params.get('commercialState') as CommercialState,
  )
    ? (params.get('commercialState') as CommercialState)
    : undefined;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get('pageSize')))
    ? Number(params.get('pageSize'))
    : 20;
  const sort = (
    ['projectNumber', 'title', 'status', 'startDate', 'targetCompletionDate'].includes(
      params.get('sort') ?? '',
    )
      ? params.get('sort')
      : 'startDate'
  ) as Sort;
  const direction = params.get('direction') === 'asc' ? 'asc' : 'desc';

  const query = useQuery(
    projectsQuery({
      search: search || undefined,
      status,
      commercialState,
      page,
      pageSize,
      sort,
      direction,
    }),
  );

  const update = (values: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([key, value]) =>
      value === undefined || value === '' || value === 'all'
        ? next.delete(key)
        : next.set(key, String(value)),
    );
    if (!('page' in values)) next.delete('page');
    setParams(next, { replace: true });
  };

  const activeFilterCount =
    Number(Boolean(status)) + Number(Boolean(commercialState));

  const activeChips: ActiveFilterChip[] = [
    status
      ? {
          key: 'status',
          label: `Project: ${formatLabel(status)}`,
          onRemove: () => update({ status: undefined }),
        }
      : null,
    commercialState
      ? {
          key: 'commercialState',
          label: `Commercial: ${formatLabel(commercialState)}`,
          onRemove: () => update({ commercialState: undefined }),
        }
      : null,
  ].filter((chip): chip is ActiveFilterChip => Boolean(chip));

  const isTerminalSelected = Boolean(
    status && terminalStatuses.includes(status),
  );

  const columns: Array<ServerColumn<Project, Sort>> = [
    {
      key: 'project',
      label: 'Project',
      sort: 'projectNumber',
      className: 'min-w-64',
      cell: (item) => (
        <div className="space-y-0.5">
          <p className="font-semibold text-xs text-foreground leading-snug">
            {item.title}
          </p>
          <p className="font-mono text-xs text-muted-foreground tabular-nums">
            {item.projectNumber}
          </p>
        </div>
      ),
    },
    {
      key: 'customer',
      label: 'Customer / Site',
      cell: (item) => (
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-foreground">
            {item.customerName}
          </p>
          <p className="text-[11px] text-muted-foreground">{item.siteName}</p>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Project State',
      sort: 'status',
      cell: (item) => <StatusBadge status={item.status} />,
    },
    {
      key: 'commercial',
      label: 'Commercial State',
      cell: (item) => <StatusBadge status={item.commercialState} />,
    },
    {
      key: 'target',
      label: 'Target Completion',
      sort: 'targetCompletionDate',
      className: 'whitespace-nowrap font-mono text-xs tabular-nums',
      cell: (item) => (
        <span className="font-mono text-xs tabular-nums text-foreground">
          {new Date(`${item.targetCompletionDate}T00:00:00`).toLocaleDateString()}
        </span>
      ),
    },
  ];

  const visibleCount = query.data?.items.length ?? 0;
  const totalCount = query.data?.total ?? 0;

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">
          Operations
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
          Projects
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Started work with immutable approved-design & quotation baselines and
          live execution tracking.
        </p>
      </div>

      <ListToolbar
        search={search}
        searchPlaceholder="Search by project #, title, customer, or site..."
        searchInputRef={searchInputRef}
        onSearch={(value) => update({ search: value })}
        activeFilters={activeFilterCount}
        activeChips={activeChips}
        onClear={() =>
          update({
            status: undefined,
            commercialState: undefined,
            search: undefined,
          })
        }
        quickFilters={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={!status ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-[11px]"
              onClick={() => update({ status: undefined })}
            >
              All
            </Button>
            {activeQuickStatuses.map((item) => (
              <Button
                key={item}
                type="button"
                size="sm"
                variant={status === item ? 'secondary' : 'ghost'}
                className="h-7 px-2.5 text-[11px]"
                onClick={() =>
                  update({ status: status === item ? undefined : item })
                }
              >
                {formatLabel(item)}
              </Button>
            ))}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={isTerminalSelected ? 'secondary' : 'ghost'}
                  className="h-7 px-2.5 text-[11px]"
                >
                  {isTerminalSelected ? formatLabel(status!) : 'Closed / Hold'}
                  <ChevronDown className="ml-1 size-3 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-36">
                {terminalStatuses.map((item) => (
                  <DropdownMenuItem
                    key={item}
                    className="text-xs"
                    onClick={() =>
                      update({ status: status === item ? undefined : item })
                    }
                  >
                    {formatLabel(item)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs font-semibold">Project State</Label>
            <Select
              value={status ?? 'all'}
              onValueChange={(value) => update({ status: value })}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All states
                </SelectItem>
                {statuses.map((value) => (
                  <SelectItem value={value} key={value} className="text-xs">
                    {formatLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Separator />

          <div className="space-y-2">
            <Label className="text-xs font-semibold">Commercial State</Label>
            <Select
              value={commercialState ?? 'all'}
              onValueChange={(value) => update({ commercialState: value })}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All commercial states
                </SelectItem>
                {commercialStates.map((value) => (
                  <SelectItem value={value} key={value} className="text-xs">
                    {formatLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </ListToolbar>

      <Card className="overflow-hidden shadow-sm">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-3">
          <div>
            <CardTitle className="text-sm font-semibold">
              Assigned Projects
            </CardTitle>
            <CardDescription className="text-xs tabular-nums">
              {query.isPending
                ? 'Loading assigned projects...'
                : `Showing ${visibleCount} of ${totalCount} ${totalCount === 1 ? 'project' : 'projects'}`}
            </CardDescription>
          </div>
          <Badge
            variant="outline"
            className="font-mono text-xs tabular-nums"
          >
            Page {page}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          {query.isError ? (
            <Alert className="m-4" variant="destructive">
              <AlertDescription>
                {getApiErrorMessage(
                  query.error,
                  'Projects are unavailable or outside your assignment.',
                )}
              </AlertDescription>
            </Alert>
          ) : (
            <ServerDataTable
              columns={columns}
              rows={query.data?.items ?? []}
              rowKey={(item) => item.id}
              loading={query.isPending}
              empty={
                <div className="mx-auto my-6 max-w-md rounded-xl border-2 border-dashed p-8 text-center">
                  <FolderKanban className="mx-auto mb-3 size-8 text-muted-foreground/60" />
                  <p className="text-sm font-semibold text-foreground">
                    No assigned projects in this view
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {activeFilterCount > 0 || search
                      ? 'Try adjusting or clearing your active filters and search query.'
                      : 'Projects appear here once started from a customer-approved design and accepted quotation.'}
                  </p>
                  {(activeFilterCount > 0 || search) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-4 h-8 text-xs"
                      onClick={() =>
                        update({
                          status: undefined,
                          commercialState: undefined,
                          search: undefined,
                        })
                      }
                    >
                      <X className="mr-1.5 size-3.5" />
                      Reset Filters
                    </Button>
                  )}
                </div>
              }
              sort={sort}
              direction={direction}
              onSort={(nextSort, nextDirection) =>
                update({ sort: nextSort, direction: nextDirection })
              }
              page={page}
              pageSize={pageSize}
              total={totalCount}
              onPageChange={(nextPage) => update({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                update({ pageSize: nextSize, page: 1 })
              }
              onRowClick={(item) => navigate(`/projects/${item.id}`)}
            />
          )}
        </CardContent>
      </Card>
    </main>
  );
}
