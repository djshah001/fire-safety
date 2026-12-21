import { useMemo, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Layers,
  Pencil,
  Plus,
  PowerOff,
} from 'lucide-react';
import { toast } from 'sonner';

import { currentUserQuery } from '@/api/auth';
import {
  amcChecklistTemplatesQuery,
  cloneAmcChecklistTemplate,
  toggleAmcChecklistTemplateStatus,
  type AmcAssetCategory,
  type AmcChecklistModuleScope,
  type AmcChecklistTemplateSummary,
} from '@/api/amc';
import { getApiErrorMessage } from '@/api/client';
import {
  ListToolbar,
  type ActiveFilterChip,
} from '@/components/data-table/ListToolbar';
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useHotkeys } from '@/hooks/useHotkeys';
import { cn } from '@/lib/utils';
import { amcStatusTone } from './amcFormat';
import { AmcModuleNav } from './AmcModuleNav';
import { AMC_CATEGORY_OPTIONS, AMC_SCOPE_OPTIONS } from './amcTemplatePresets';

const PAGE_SIZE = 25;

export function AmcChecklistTemplatesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const userQuery = useQuery(currentUserQuery);
  const canManage =
    userQuery.data?.permissions.includes('system.access.all') ||
    userQuery.data?.permissions.includes('amc.contract.manage');

  const search = searchParams.get('search') ?? '';
  const categoryParam = searchParams.get('category') ?? '';
  const scopeParam = searchParams.get('moduleScope') ?? '';
  const statusParam = searchParams.get('status') ?? '';

  const category = AMC_CATEGORY_OPTIONS.some((c) => c.value === categoryParam)
    ? (categoryParam as AmcAssetCategory)
    : undefined;
  const moduleScope = AMC_SCOPE_OPTIONS.some((s) => s.value === scopeParam)
    ? (scopeParam as AmcChecklistModuleScope)
    : undefined;
  const status =
    statusParam === 'active' || statusParam === 'inactive'
      ? statusParam
      : undefined;
  const page = Math.max(1, Number(searchParams.get('page') ?? '1') || 1);

  useHotkeys({
    f: () => searchInputRef.current?.focus(),
    c: () => {
      if (canManage) navigate('/amc/templates/new');
    },
  });

  const templatesQuery = useQuery(
    amcChecklistTemplatesQuery({
      page,
      limit: PAGE_SIZE,
      search: search || undefined,
      category,
      moduleScope,
      status,
    }),
  );

  const updateParams = (
    patch: Record<string, string | undefined>,
    resetPage = true,
  ) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === 'all') next.delete(k);
      else next.set(k, v);
    }
    if (resetPage) next.delete('page');
    setSearchParams(next, { replace: true });
  };

  const cloneMutation = useMutation({
    mutationFn: (tpl: AmcChecklistTemplateSummary) =>
      cloneAmcChecklistTemplate(tpl.id),
    async onSuccess(cloned) {
      await queryClient.invalidateQueries({ queryKey: ['amc'] });
      toast.success(`Cloned "${cloned.title}" as "${cloned.code}".`);
      navigate(`/amc/templates/${cloned.id}/edit`);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const statusMutation = useMutation({
    mutationFn: (vars: {
      tpl: AmcChecklistTemplateSummary;
      isActive: boolean;
    }) =>
      toggleAmcChecklistTemplateStatus(vars.tpl.id, {
        isActive: vars.isActive,
        expectedVersion: vars.tpl.rowVersion,
      }),
    async onSuccess(updated) {
      await queryClient.invalidateQueries({ queryKey: ['amc'] });
      toast.success(
        updated.isActive
          ? `"${updated.title}" activated.`
          : `"${updated.title}" deactivated.`,
      );
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const categoryLabel = useMemo(
    () => new Map(AMC_CATEGORY_OPTIONS.map((c) => [c.value, c.label])),
    [],
  );
  const scopeLabel = useMemo(
    () => new Map(AMC_SCOPE_OPTIONS.map((s) => [s.value, s.shortLabel])),
    [],
  );

  const activeChips: ActiveFilterChip[] = [];
  if (category) {
    activeChips.push({
      key: 'category',
      label: `Category: ${categoryLabel.get(category) ?? category}`,
      onRemove: () => updateParams({ category: undefined }),
    });
  }
  if (moduleScope) {
    activeChips.push({
      key: 'moduleScope',
      label: `Scope: ${scopeLabel.get(moduleScope) ?? moduleScope}`,
      onRemove: () => updateParams({ moduleScope: undefined }),
    });
  }
  if (status) {
    activeChips.push({
      key: 'status',
      label: `Status: ${status === 'active' ? 'Active' : 'Inactive'}`,
      onRemove: () => updateParams({ status: undefined }),
    });
  }

  const rows = templatesQuery.data?.items ?? [];
  const total = templatesQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            AMC Checking Report Templates
          </h1>
          <p className="text-xs text-muted-foreground">
            Configure sectioned PM visit checklists with Pass/Fail checks,
            numeric min/max gauges, dropdown readings, mandatory gates, and
            fail-photo rules.
          </p>
        </div>
        {canManage && (
          <Button asChild size="sm" className="h-9 gap-1.5 text-xs">
            <Link to="/amc/templates/new">
              <Plus className="size-3.5" />
              New Checking Template
            </Link>
          </Button>
        )}
      </div>

      <AmcModuleNav active="templates" />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <ClipboardCheck className="size-4 text-primary" />
                Template Register
              </CardTitle>
              <CardDescription className="text-xs">
                {total} checking template{total === 1 ? '' : 's'} configured
              </CardDescription>
            </div>
            <Badge variant="outline" className="font-mono text-xs">
              Page {page}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <ListToolbar
            search={search}
            onSearch={(val) => updateParams({ search: val || undefined })}
            searchPlaceholder="Search template code, title, description… (f)"
            searchInputRef={searchInputRef}
            activeChips={activeChips}
            activeFilters={activeChips.length}
            onClear={() =>
              updateParams({
                search: undefined,
                category: undefined,
                moduleScope: undefined,
                status: undefined,
              })
            }
          >
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">System Category</Label>
                <Select
                  value={category ?? 'all'}
                  onValueChange={(val) =>
                    updateParams({ category: val === 'all' ? undefined : val })
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All categories
                    </SelectItem>
                    {AMC_CATEGORY_OPTIONS.map((c) => (
                      <SelectItem
                        key={c.value}
                        value={c.value}
                        className="text-xs"
                      >
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Module Scope</Label>
                <Select
                  value={moduleScope ?? 'all'}
                  onValueChange={(val) =>
                    updateParams({
                      moduleScope: val === 'all' ? undefined : val,
                    })
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All scopes" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All scopes
                    </SelectItem>
                    {AMC_SCOPE_OPTIONS.map((s) => (
                      <SelectItem
                        key={s.value}
                        value={s.value}
                        className="text-xs"
                      >
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Status</Label>
                <Select
                  value={status ?? 'all'}
                  onValueChange={(val) =>
                    updateParams({ status: val === 'all' ? undefined : val })
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all" className="text-xs">
                      All statuses
                    </SelectItem>
                    <SelectItem value="active" className="text-xs">
                      Active
                    </SelectItem>
                    <SelectItem value="inactive" className="text-xs">
                      Inactive
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </ListToolbar>

          {templatesQuery.isError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                {getApiErrorMessage(
                  templatesQuery.error,
                  'Could not load AMC checking templates.',
                )}
              </AlertDescription>
            </Alert>
          )}

          {templatesQuery.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-muted/15 px-6 py-12 text-center">
              <ClipboardCheck className="size-9 text-muted-foreground/60" />
              <div className="space-y-1">
                <p className="text-sm font-semibold">
                  No checking templates found
                </p>
                <p className="max-w-md text-xs text-muted-foreground">
                  Create your first sectioned AMC checking template or reset your
                  active filters.
                </p>
              </div>
              {canManage && (
                <Button asChild size="sm" className="gap-1.5">
                  <Link to="/amc/templates/new">
                    <Plus className="size-4" />
                    Create Checking Template
                  </Link>
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-xs">Code</TableHead>
                      <TableHead className="text-xs">Template</TableHead>
                      <TableHead className="text-xs">Category</TableHead>
                      <TableHead className="text-xs">Scope</TableHead>
                      <TableHead className="text-xs">Structure</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-right text-xs">
                        Actions
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((tpl) => {
                      const items = Array.isArray(tpl.items) ? tpl.items : [];
                      const sectionCount = new Set(
                        items.map(
                          (it) => it.sectionTitle?.trim() || 'General',
                        ),
                      ).size;
                      const mandatoryCount = items.filter(
                        (it) => it.isMandatory,
                      ).length;

                      return (
                        <TableRow key={tpl.id}>
                          <TableCell className="align-top">
                            <div className="flex flex-col gap-1">
                              <Badge
                                variant="outline"
                                className="w-fit font-mono text-xs uppercase"
                              >
                                {tpl.code}
                              </Badge>
                              <span className="font-mono text-xs text-muted-foreground">
                                v{tpl.version}
                              </span>
                            </div>
                          </TableCell>

                          <TableCell className="max-w-md align-top">
                            <Link
                              to={`/amc/templates/${tpl.id}/edit`}
                              className="text-sm font-semibold text-foreground hover:text-primary hover:underline"
                            >
                              {tpl.title}
                            </Link>
                            {tpl.description && (
                              <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                                {tpl.description}
                              </p>
                            )}
                            {typeof tpl.usageCount === 'number' &&
                              tpl.usageCount > 0 && (
                                <p className="mt-1 text-xs text-muted-foreground">
                                  Used on{' '}
                                  <span className="font-mono font-medium text-foreground">
                                    {tpl.usageCount}
                                  </span>{' '}
                                  PM visit{tpl.usageCount === 1 ? '' : 's'}
                                </p>
                              )}
                          </TableCell>

                          <TableCell className="align-top text-xs">
                            <Badge variant="secondary" className="text-xs">
                              {categoryLabel.get(tpl.category) ?? tpl.category}
                            </Badge>
                          </TableCell>

                          <TableCell className="align-top text-xs">
                            <Badge variant="outline" className="text-xs">
                              {scopeLabel.get(tpl.moduleScope) ??
                                tpl.moduleScope}
                            </Badge>
                          </TableCell>

                          <TableCell className="align-top text-xs">
                            <div className="flex flex-col gap-0.5">
                              <span className="inline-flex items-center gap-1 font-medium">
                                <Layers className="size-3.5 text-muted-foreground" />
                                {sectionCount} section
                                {sectionCount === 1 ? '' : 's'} · {items.length}{' '}
                                check{items.length === 1 ? '' : 's'}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {mandatoryCount} mandatory
                              </span>
                            </div>
                          </TableCell>

                          <TableCell className="align-top">
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-xs',
                                tpl.isActive
                                  ? amcStatusTone.active
                                  : amcStatusTone.cancelled,
                              )}
                            >
                              {tpl.isActive ? 'Active' : 'Inactive'}
                            </Badge>
                          </TableCell>

                          <TableCell className="text-right align-top">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              <Button
                                asChild
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 px-2.5 text-xs"
                              >
                                <Link to={`/amc/templates/${tpl.id}/edit`}>
                                  <Pencil className="size-3" />
                                  {canManage ? 'Edit' : 'View'}
                                </Link>
                              </Button>
                              {canManage && (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 px-2.5 text-xs"
                                    disabled={cloneMutation.isPending}
                                    onClick={() => cloneMutation.mutate(tpl)}
                                  >
                                    <Copy className="size-3" />
                                    Clone
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 gap-1 px-2.5 text-xs"
                                    disabled={statusMutation.isPending}
                                    onClick={() =>
                                      statusMutation.mutate({
                                        tpl,
                                        isActive: !tpl.isActive,
                                      })
                                    }
                                  >
                                    {tpl.isActive ? (
                                      <>
                                        <PowerOff className="size-3" />
                                        Deactivate
                                      </>
                                    ) : (
                                      <>
                                        <CheckCircle2 className="size-3" />
                                        Activate
                                      </>
                                    )}
                                  </Button>
                                </>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {total} template{total === 1 ? '' : 's'} · Page {page} of{' '}
                  {totalPages}
                </span>
                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      disabled={page <= 1}
                      onClick={() =>
                        updateParams({ page: String(page - 1) }, false)
                      }
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      disabled={page >= totalPages}
                      onClick={() =>
                        updateParams({ page: String(page + 1) }, false)
                      }
                    >
                      Next
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
