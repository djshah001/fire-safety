import { Decimal } from 'decimal.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy,
  Edit3,
  Eye,
  Loader2,
  Lock,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { z } from 'zod';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  cloneSystemPack,
  createSystemPack,
  deleteSystemPack,
  systemPacksDirectoryQuery,
  updateSystemPack,
  type SystemPack,
  type SystemPackDirectorySort,
  type SystemPackTask,
} from '@/api/execution';
import {
  ListToolbar,
  type ActiveFilterChip,
} from '@/components/data-table/ListToolbar';
import {
  ServerDataTable,
  type ServerColumn,
} from '@/components/data-table/ServerDataTable';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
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
  SearchableMultiSelect,
  type SearchableSelectOption,
} from '@/components/ui/searchable-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useHotkeys } from '@/hooks/useHotkeys';
import { cn } from '@/lib/utils';

export type EditablePackTask = Omit<
  SystemPackTask,
  'id' | 'packId' | 'packCode' | 'packName'
> & {
  localId: string;
  isActive: boolean;
};

export const PROTOCOL_TEST_TYPE_OPTIONS: ReadonlyArray<SearchableSelectOption> = [
  { value: 'hydrostatic_pressure', label: 'Hydrostatic Pressure' },
  { value: 'flushing', label: 'Line Flushing' },
  { value: 'smoke_detector_response', label: 'Smoke Detector Response' },
  { value: 'sounder_db_level', label: 'Sounder dB Level' },
  { value: 'insulation_resistance', label: 'Insulation Resistance' },
  { value: 'pump_flow_head', label: 'Pump Flow & Head' },
  { value: 'other', label: 'Other Commissioning Test' },
];

const TASK_TYPE_OPTIONS = [
  { value: 'execution', label: 'Execution' },
  { value: 'procurement', label: 'Procurement' },
  { value: 'quality_gate', label: 'Quality Gate' },
  { value: 'statutory', label: 'Statutory' },
  { value: 'closeout', label: 'Closeout' },
] as const;

const DEFAULT_ROLE_OPTIONS = [
  { value: '__none__', label: 'Unassigned' },
  { value: 'site_engineer', label: 'Site Engineer' },
  { value: 'design', label: 'Design Team' },
  { value: 'purchase', label: 'Purchase Team' },
  { value: 'project_manager', label: 'Project Manager' },
] as const;

const AUTO_HOOK_OPTIONS = [
  { value: '__none__', label: 'None (Manual DPR)' },
  { value: 'pod_delivery', label: 'On Store POD Verified' },
  { value: 'site_return_accepted', label: 'On Site Return Accepted' },
  { value: 'noc_accepted', label: 'On Fire NOC Accepted' },
  { value: 'handover_certified', label: 'On Handover Certified' },
] as const;

const EXTERNAL_PARTY_OPTIONS = [
  { value: 'client', label: 'Client' },
  { value: 'authority', label: 'Fire Authority' },
  { value: 'mep_contractor', label: 'MEP Contractor' },
] as const;

export const systemPackFormSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(
      /^[A-Z0-9][A-Z0-9-]{2,39}$/,
      'Pack code must be 3–40 uppercase letters, digits, or hyphens.',
    ),
  name: z.string().trim().min(2, 'Pack name must be at least 2 characters.').max(150),
  description: z.string().trim().max(1000).optional().nullable(),
  isCore: z.boolean(),
  orderIndex: z.coerce.number().int().min(0).max(999),
  isActive: z.boolean(),
});

export function deriveNextTaskCode(packCode: string, existingCount: number): string {
  const cleaned = packCode
    .replace(/^PACK-/, '')
    .replace(/[^A-Z0-9]/gi, '')
    .toUpperCase();
  const prefix = (cleaned.slice(0, 3) || 'TSK').padEnd(2, 'X');
  return `${prefix}-${String(existingCount + 1).padStart(2, '0')}`;
}

export function createDefaultPackTask(
  packCode: string,
  index: number,
  initialWeight = '0.00',
): EditablePackTask {
  return {
    localId: crypto.randomUUID(),
    code: deriveNextTaskCode(packCode, index),
    title: index === 0 ? 'Initial Site Survey & Mobilization' : 'Execution Task',
    taskType: 'execution',
    defaultRole: 'site_engineer',
    durationDays: 2,
    orderIndex: index + 1,
    dependsOnTaskCodes: [],
    requiresPackCodes: [],
    defaultWeightage: initialWeight,
    requiredTestTypes: [],
    autoHookType: null,
    isExternalWait: false,
    externalWaitParty: null,
    isActive: true,
  };
}

/**
 * Scales active task weights proportionally to sum to exact 100.00%,
 * placing any rounding remainder on the last active task.
 */
export function normalizeSystemPackTasks(
  tasks: EditablePackTask[],
): EditablePackTask[] {
  const activeIndices = tasks
    .map((t, idx) => (t.isActive ? idx : -1))
    .filter((idx) => idx >= 0);
  if (activeIndices.length === 0) return tasks;

  const currentSum = activeIndices.reduce(
    (sum, idx) => sum.plus(new Decimal(tasks[idx]!.defaultWeightage || '0')),
    new Decimal(0),
  );
  let running = new Decimal(0);

  return tasks.map((task, idx) => {
    if (!task.isActive) return task;
    const activePos = activeIndices.indexOf(idx);
    if (activePos === activeIndices.length - 1) {
      return {
        ...task,
        defaultWeightage: Decimal.max(
          new Decimal(0),
          new Decimal(100).minus(running),
        )
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          .toFixed(2),
      };
    }
    const share = currentSum.gt(0)
      ? new Decimal(task.defaultWeightage || '0')
          .mul(100)
          .div(currentSum)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : new Decimal(100)
          .div(activeIndices.length)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    running = running.plus(share);
    return {
      ...task,
      defaultWeightage: share.toFixed(2),
    };
  });
}

type SheetMode = 'closed' | 'create' | 'edit' | 'view_global';

const scopeQuickFilters = [
  { value: 'all', label: 'All' },
  { value: 'global', label: 'Global Default' },
  { value: 'custom', label: 'Company Custom' },
] as const;

export function ProjectSystemPacksPage() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const { data: currentUser } = useQuery(currentUserQuery);
  const perms = currentUser?.permissions ?? [];
  const canManage =
    perms.includes('system.access.all') ||
    perms.includes('project.template.manage');

  // URL-synced directory state
  const search = params.get('search') ?? '';
  const scopeRaw = params.get('scope');
  const scope: 'all' | 'global' | 'custom' =
    scopeRaw === 'global' || scopeRaw === 'custom' ? scopeRaw : 'all';
  const coreOnlyParam = params.get('coreOnly');
  const coreOnly =
    coreOnlyParam === 'true'
      ? true
      : coreOnlyParam === 'false'
        ? false
        : undefined;
  const statusParam = params.get('status');
  const status: 'all' | 'active' | 'inactive' =
    statusParam === 'active' || statusParam === 'inactive'
      ? statusParam
      : 'all';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const pageSize = [10, 20, 50, 100].includes(Number(params.get('pageSize')))
    ? Number(params.get('pageSize'))
    : 20;
  const sortRaw = params.get('sort') ?? 'orderIndex';
  const sort: SystemPackDirectorySort = (
    ['orderIndex', 'code', 'name', 'scope', 'taskCount'] as const
  ).includes(sortRaw as SystemPackDirectorySort)
    ? (sortRaw as SystemPackDirectorySort)
    : 'orderIndex';
  const direction = params.get('direction') === 'desc' ? 'desc' : 'asc';

  const directoryQuery = useQuery(
    systemPacksDirectoryQuery({
      search: search || undefined,
      scope,
      coreOnly,
      status: status === 'all' ? undefined : status,
      sort,
      direction,
      page,
      pageSize,
    }),
  );

  const updateUrl = (values: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([key, val]) => {
      if (val === undefined || val === '' || val === 'all') {
        next.delete(key);
      } else {
        next.set(key, String(val));
      }
    });
    if (!('page' in values)) next.delete('page');
    setParams(next, { replace: true });
  };

  // Sheet & dialog state
  const [sheetMode, setSheetMode] = useState<SheetMode>('closed');
  const [selectedPack, setSelectedPack] = useState<SystemPack | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SystemPack | null>(null);

  // Form state inside Unified Pack Sheet
  const [packCode, setPackCode] = useState('');
  const [packName, setPackName] = useState('');
  const [packDesc, setPackDesc] = useState('');
  const [packIsCore, setPackIsCore] = useState(false);
  const [packOrderIndex, setPackOrderIndex] = useState('10');
  const [packIsActive, setPackIsActive] = useState(true);
  const [packTasks, setPackTasks] = useState<EditablePackTask[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  const openCreateSheet = () => {
    const total = directoryQuery.data?.total ?? 7;
    const defaultCode = `PACK-CUSTOM-${String(total + 1).padStart(2, '0')}`;
    setSelectedPack(null);
    setPackCode(defaultCode);
    setPackName('');
    setPackDesc('');
    setPackIsCore(false);
    setPackOrderIndex(String(total + 1));
    setPackIsActive(true);
    setPackTasks([createDefaultPackTask(defaultCode, 0, '100.00')]);
    setFormError(null);
    setSheetMode('create');
  };

  const openPackSheet = (pack: SystemPack) => {
    setSelectedPack(pack);
    setPackCode(pack.code);
    setPackName(pack.name);
    setPackDesc(pack.description ?? '');
    setPackIsCore(Boolean(pack.isCore));
    setPackOrderIndex(String(pack.orderIndex ?? 1));
    setPackIsActive(pack.isActive !== false);
    setPackTasks(
      pack.tasks.map((t, idx) => ({
        localId: t.id ?? crypto.randomUUID(),
        code: t.code,
        title: t.title,
        taskType: t.taskType,
        defaultRole: t.defaultRole ?? null,
        durationDays: t.durationDays,
        orderIndex: t.orderIndex ?? idx + 1,
        dependsOnTaskCodes: t.dependsOnTaskCodes ?? [],
        requiresPackCodes: t.requiresPackCodes ?? [],
        defaultWeightage: t.defaultWeightage,
        requiredTestTypes: t.requiredTestTypes ?? [],
        autoHookType: t.autoHookType ?? null,
        isExternalWait: Boolean(t.isExternalWait),
        externalWaitParty: t.externalWaitParty ?? null,
        isActive: t.isActive !== false,
      })),
    );
    setFormError(null);
    setSheetMode(pack.companyId === null ? 'view_global' : 'edit');
  };

  useHotkeys({
    f: () => searchInputRef.current?.focus(),
    c: () => {
      if (canManage && sheetMode === 'closed') openCreateSheet();
    },
  });

  const weightSum = useMemo(
    () =>
      packTasks
        .filter((t) => t.isActive)
        .reduce(
          (sum, t) => sum.plus(new Decimal(t.defaultWeightage || '0')),
          new Decimal(0),
        ),
    [packTasks],
  );

  const isExactWeight100 = weightSum.eq(100);

  const cloneMutation = useMutation({
    mutationFn: (pack: SystemPack) => cloneSystemPack(pack.id, {}),
    onSuccess: (cloned) => {
      toast.success(`Cloned "${cloned.name}" for company customization`);
      queryClient.invalidateQueries({ queryKey: ['execution', 'system-packs'] });
      openPackSheet(cloned);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Failed to clone system pack')),
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const parsedMeta = systemPackFormSchema.safeParse({
        code: packCode.trim().toUpperCase(),
        name: packName.trim(),
        description: packDesc.trim() || null,
        isCore: packIsCore,
        orderIndex: Number(packOrderIndex) || 0,
        isActive: packIsActive,
      });
      if (!parsedMeta.success) {
        throw new Error(parsedMeta.error.issues[0]?.message ?? 'Check pack details.');
      }
      const activeTasks = packTasks.filter((t) => t.isActive);
      if (activeTasks.length === 0) {
        throw new Error('At least one active task is required.');
      }
      if (!isExactWeight100) {
        throw new Error(
          `Active task weights must sum to exact 100.00% (currently ${weightSum.toFixed(2)}%). Click "Normalize to 100%".`,
        );
      }

      const taskPayload = packTasks.map((t, idx) => ({
        code: t.code.trim(),
        title: t.title.trim(),
        taskType: t.taskType,
        defaultRole: t.defaultRole || null,
        durationDays: Math.max(1, Number(t.durationDays) || 1),
        orderIndex: idx + 1,
        dependsOnTaskCodes: t.dependsOnTaskCodes,
        requiresPackCodes: t.requiresPackCodes,
        defaultWeightage: new Decimal(t.defaultWeightage || '0').toFixed(2),
        requiredTestTypes:
          t.taskType === 'quality_gate' ? t.requiredTestTypes : [],
        autoHookType: t.autoHookType || null,
        isExternalWait: Boolean(t.isExternalWait),
        externalWaitParty: t.isExternalWait ? t.externalWaitParty || 'client' : null,
        isActive: t.isActive,
      }));

      if (sheetMode === 'create') {
        return createSystemPack({
          ...parsedMeta.data,
          tasks: taskPayload,
        });
      }
      return updateSystemPack(selectedPack!.id, {
        name: parsedMeta.data.name,
        description: parsedMeta.data.description,
        isCore: parsedMeta.data.isCore,
        orderIndex: parsedMeta.data.orderIndex,
        isActive: parsedMeta.data.isActive,
        tasks: taskPayload,
      });
    },
    onSuccess: (saved) => {
      toast.success(
        sheetMode === 'create'
          ? `Created pack "${saved.name}" (${saved.code})`
          : `Saved "${saved.name}" (v${saved.version})`,
      );
      setSheetMode('closed');
      setSelectedPack(null);
      queryClient.invalidateQueries({ queryKey: ['execution', 'system-packs'] });
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err, 'Failed to save system pack');
      setFormError(msg);
      toast.error(msg);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (packId: string) => deleteSystemPack(packId),
    onSuccess: (res) => {
      toast.success(
        res.mode === 'deactivated'
          ? 'Custom pack deactivated (already applied on projects)'
          : 'Custom pack deleted',
      );
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ['execution', 'system-packs'] });
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Failed to delete system pack')),
  });

  const isReadOnlyGlobal = sheetMode === 'view_global';

  const activeFilterCount =
    Number(scope !== 'all') +
    Number(coreOnly !== undefined) +
    Number(status !== 'all');

  const activeChips: ActiveFilterChip[] = [
    scope !== 'all'
      ? {
          key: 'scope',
          label: `Scope: ${scope === 'global' ? 'Global Default' : 'Company Custom'}`,
          onRemove: () => updateUrl({ scope: undefined }),
        }
      : null,
    coreOnly !== undefined
      ? {
          key: 'coreOnly',
          label: `Type: ${coreOnly ? 'Core Only' : 'Optional Only'}`,
          onRemove: () => updateUrl({ coreOnly: undefined }),
        }
      : null,
    status !== 'all'
      ? {
          key: 'status',
          label: `Status: ${status === 'active' ? 'Active' : 'Inactive'}`,
          onRemove: () => updateUrl({ status: undefined }),
        }
      : null,
  ].filter((c): c is ActiveFilterChip => Boolean(c));

  const rows = directoryQuery.data?.items ?? [];
  const totalCount = directoryQuery.data?.total ?? 0;

  const columns: Array<ServerColumn<SystemPack, SystemPackDirectorySort>> = [
    {
      key: 'pack',
      label: 'Pack',
      sort: 'name',
      className: 'min-w-64 px-3 py-2',
      cell: (pack) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-foreground leading-snug">
              {pack.name}
            </span>
            {pack.isCore && (
              <Badge
                variant="outline"
                className="h-5 gap-1 rounded-md border-border bg-transparent px-1.5 text-xs font-normal text-foreground"
              >
                <Lock className="size-3 text-muted-foreground" />
                Core
              </Badge>
            )}
          </div>
          <p className="font-mono text-xs text-muted-foreground tabular-nums">
            {pack.code}
          </p>
        </div>
      ),
    },
    {
      key: 'scope',
      label: 'Scope',
      sort: 'scope',
      className: 'whitespace-nowrap px-3 py-2 text-xs text-foreground',
      cell: (pack) =>
        pack.companyId === null ? (
          <span className="text-xs text-muted-foreground">Global Default</span>
        ) : (
          <span className="font-mono text-xs tabular-nums text-foreground">
            Company Custom · v{pack.version}
          </span>
        ),
    },
    {
      key: 'tasks',
      label: 'Tasks & Duration',
      sort: 'taskCount',
      className: 'whitespace-nowrap px-3 py-2 font-mono text-xs tabular-nums text-foreground',
      cell: (pack) => {
        const activeTasks = pack.tasks.filter((t) => t.isActive !== false);
        const totalDays = activeTasks.reduce((sum, t) => sum + t.durationDays, 0);
        return (
          <span className="font-mono text-xs tabular-nums">
            {activeTasks.length} {activeTasks.length === 1 ? 'task' : 'tasks'} · {totalDays}d
          </span>
        );
      },
    },
    {
      key: 'status',
      label: 'Status',
      className: 'whitespace-nowrap px-3 py-2 text-xs',
      cell: (pack) => (
        <span className="inline-flex items-center gap-1.5 text-xs">
          <span
            className={cn(
              'size-2 rounded-full',
              pack.isActive !== false ? 'bg-emerald-500' : 'bg-muted-foreground/60',
            )}
          />
          <span className={pack.isActive !== false ? 'text-foreground' : 'text-muted-foreground'}>
            {pack.isActive !== false ? 'Active' : 'Inactive'}
          </span>
        </span>
      ),
    },
    {
      key: 'actions',
      label: 'Actions',
      className: 'whitespace-nowrap px-3 py-2 text-right',
      cell: (pack) => {
        const isGlobal = pack.companyId === null;
        return (
          <div
            className="flex items-center justify-end gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            {isGlobal ? (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-7 text-muted-foreground hover:text-foreground"
                      aria-label={`Inspect ${pack.name}`}
                      onClick={() => openPackSheet(pack)}
                    >
                      <Eye className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Inspect Global Pack</TooltipContent>
                </Tooltip>
                {canManage && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-foreground"
                        aria-label={`Clone & Customize ${pack.name}`}
                        disabled={cloneMutation.isPending}
                        onClick={() => cloneMutation.mutate(pack)}
                      >
                        <Copy className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Clone &amp; Customize</TooltipContent>
                  </Tooltip>
                )}
              </>
            ) : (
              canManage && (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-foreground"
                        aria-label={`Edit ${pack.name}`}
                        onClick={() => openPackSheet(pack)}
                      >
                        <Edit3 className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Edit Pack</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        aria-label={`Delete ${pack.name}`}
                        disabled={deleteMutation.isPending}
                        onClick={() => setDeleteTarget(pack)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Delete / Archive Pack</TooltipContent>
                  </Tooltip>
                </>
              )
            )}
          </div>
        );
      },
    },
  ];

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Administration
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
            Project System Packs
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Reusable fire safety execution workstreams, dependencies, quality gates, and automation hooks.
          </p>
        </div>
        {canManage && (
          <Button
            type="button"
            size="sm"
            className="h-9 gap-1.5 text-xs"
            onClick={openCreateSheet}
          >
            <Plus className="size-3.5" />
            New System Pack
          </Button>
        )}
      </div>

      <ListToolbar
        search={search}
        searchPlaceholder="Search pack code, name, or description..."
        searchInputRef={searchInputRef}
        onSearch={(value) => updateUrl({ search: value })}
        activeFilters={activeFilterCount}
        activeChips={activeChips}
        onClear={() =>
          updateUrl({
            search: undefined,
            scope: undefined,
            coreOnly: undefined,
            status: undefined,
          })
        }
        quickFilters={
          <div className="flex flex-wrap items-center gap-1.5">
            {scopeQuickFilters.map((qf) => (
              <Button
                key={qf.value}
                type="button"
                size="sm"
                variant={scope === qf.value ? 'secondary' : 'ghost'}
                className="h-7 px-2.5 text-xs"
                onClick={() =>
                  updateUrl({ scope: qf.value === 'all' ? undefined : qf.value })
                }
              >
                {qf.label}
              </Button>
            ))}
          </div>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label className="text-xs font-semibold">Template Type</Label>
            <Select
              value={
                coreOnly === undefined ? 'all' : coreOnly ? 'core' : 'optional'
              }
              onValueChange={(val) =>
                updateUrl({
                  coreOnly:
                    val === 'core'
                      ? 'true'
                      : val === 'optional'
                        ? 'false'
                        : undefined,
                })
              }
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All Types
                </SelectItem>
                <SelectItem value="core" className="text-xs">
                  Core Packs Only
                </SelectItem>
                <SelectItem value="optional" className="text-xs">
                  Optional Packs Only
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Separator />

          <div className="space-y-2">
            <Label className="text-xs font-semibold">Status</Label>
            <Select
              value={status}
              onValueChange={(val) =>
                updateUrl({ status: val === 'all' ? undefined : val })
              }
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all" className="text-xs">
                  All Statuses
                </SelectItem>
                <SelectItem value="active" className="text-xs">
                  Active Only
                </SelectItem>
                <SelectItem value="inactive" className="text-xs">
                  Inactive Only
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </ListToolbar>

      <Card className="overflow-hidden shadow-none">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-3">
          <div>
            <CardTitle className="text-sm font-semibold">
              System Pack Directory
            </CardTitle>
            <CardDescription className="text-xs tabular-nums">
              {directoryQuery.isPending
                ? 'Loading system packs...'
                : `Showing ${rows.length} of ${totalCount} ${totalCount === 1 ? 'pack' : 'packs'}`}
            </CardDescription>
          </div>
          <Badge variant="outline" className="font-mono text-xs tabular-nums">
            Page {page}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          {directoryQuery.isError ? (
            <Alert className="m-4" variant="destructive">
              <AlertTitle className="text-xs font-semibold">
                Unable to load system packs
              </AlertTitle>
              <AlertDescription className="text-xs">
                {getApiErrorMessage(directoryQuery.error)}
              </AlertDescription>
            </Alert>
          ) : (
            <ServerDataTable
              columns={columns}
              rows={rows}
              rowKey={(pack) => pack.id}
              loading={directoryQuery.isPending}
              empty={
                <div className="mx-auto my-6 max-w-md px-4 py-6 text-center">
                  <p className="text-xs text-muted-foreground">
                    {activeFilterCount > 0 || search
                      ? 'No system packs match your current search and filters.'
                      : 'No project system packs are available yet.'}
                  </p>
                  {activeFilterCount > 0 || search ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-3 h-8 text-xs"
                      onClick={() =>
                        updateUrl({
                          search: undefined,
                          scope: undefined,
                          coreOnly: undefined,
                          status: undefined,
                        })
                      }
                    >
                      <X className="mr-1.5 size-3.5" />
                      Reset Filters
                    </Button>
                  ) : (
                    canManage && (
                      <Button
                        type="button"
                        size="sm"
                        className="mt-3 h-8 text-xs"
                        onClick={openCreateSheet}
                      >
                        <Plus className="mr-1.5 size-3.5" />
                        New System Pack
                      </Button>
                    )
                  )}
                </div>
              }
              sort={sort}
              direction={direction}
              onSort={(nextSort, nextDirection) =>
                updateUrl({ sort: nextSort, direction: nextDirection })
              }
              page={page}
              pageSize={pageSize}
              total={totalCount}
              onPageChange={(nextPage) => updateUrl({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                updateUrl({ pageSize: nextSize, page: 1 })
              }
              onRowClick={openPackSheet}
            />
          )}
        </CardContent>
      </Card>

      {/* Unified Create / Inspect / Edit System Pack Sheet */}
      <Sheet
        open={sheetMode !== 'closed'}
        onOpenChange={(open) => {
          if (!open) {
            setSheetMode('closed');
            setSelectedPack(null);
          }
        }}
      >
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-4xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <SheetTitle className="text-base font-semibold">
                    {sheetMode === 'create'
                      ? 'New System Pack'
                      : isReadOnlyGlobal
                        ? `Global System Pack: ${selectedPack?.code}`
                        : `Customize Pack: ${selectedPack?.code}`}
                  </SheetTitle>
                  {isReadOnlyGlobal && (
                    <Badge variant="outline" className="gap-1 text-xs font-normal">
                      <Lock className="size-3" />
                      Global Default (Read-Only)
                    </Badge>
                  )}
                </div>
                <SheetDescription className="text-xs">
                  {isReadOnlyGlobal
                    ? 'Global templates are read-only across silos. Clone this pack to create a company-editable version.'
                    : 'Active task weights must sum to exact 100.00%. Dependency cycles and duplicate task codes are blocked.'}
                </SheetDescription>
              </div>
              {isReadOnlyGlobal && canManage && selectedPack && (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  disabled={cloneMutation.isPending}
                  onClick={() => cloneMutation.mutate(selectedPack)}
                >
                  {cloneMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  Clone &amp; Customize
                </Button>
              )}
            </div>
          </SheetHeader>

          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
            {formError && (
              <Alert variant="destructive">
                <AlertTitle className="text-xs font-semibold">
                  Unable to save system pack
                </AlertTitle>
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}

            {/* Section 1: Pack Details */}
            <section className="space-y-4">
              <div className="flex items-center justify-between border-b border-border pb-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  1. Pack Details
                </h2>
                {selectedPack && !isReadOnlyGlobal && (
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    v{selectedPack.version}
                  </span>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pack-code" className="text-xs font-semibold">
                    Pack Code *
                  </Label>
                  <Input
                    id="pack-code"
                    className="h-9 font-mono text-xs uppercase"
                    placeholder="e.g. PACK-GAS-SUPPRESSION"
                    value={packCode}
                    disabled={sheetMode !== 'create'}
                    onChange={(e) =>
                      setPackCode(
                        e.target.value
                          .toUpperCase()
                          .replace(/[^A-Z0-9-]/g, ''),
                      )
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    3–40 uppercase characters and hyphens. Immutable after creation.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pack-name" className="text-xs font-semibold">
                    Pack Name *
                  </Label>
                  <Input
                    id="pack-name"
                    className="h-9 text-xs"
                    placeholder="e.g. Clean Agent / FM-200 Gas Suppression"
                    value={packName}
                    disabled={isReadOnlyGlobal}
                    onChange={(e) => setPackName(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="pack-desc" className="text-xs font-semibold">
                    Description
                  </Label>
                  <Textarea
                    id="pack-desc"
                    rows={2}
                    className="text-xs"
                    placeholder="Workstream scope, prerequisites, and standard commissioning gates"
                    value={packDesc}
                    disabled={isReadOnlyGlobal}
                    onChange={(e) => setPackDesc(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pack-order" className="text-xs font-semibold">
                    Display Order
                  </Label>
                  <Input
                    id="pack-order"
                    type="number"
                    min={0}
                    max={999}
                    className="h-9 w-32 font-mono text-xs tabular-nums"
                    value={packOrderIndex}
                    disabled={isReadOnlyGlobal}
                    onChange={(e) => setPackOrderIndex(e.target.value)}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-6 pt-5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                    <Checkbox
                      checked={packIsCore}
                      disabled={isReadOnlyGlobal}
                      onCheckedChange={(checked) =>
                        setPackIsCore(checked === true)
                      }
                    />
                    <span>Core Pack (Included by default)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                    <Checkbox
                      checked={packIsActive}
                      disabled={isReadOnlyGlobal}
                      onCheckedChange={(checked) =>
                        setPackIsActive(checked === true)
                      }
                    />
                    <span>Active</span>
                  </label>
                </div>
              </div>
            </section>

            {/* Section 2: Two-Tier Task Editor */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    2. Tasks, Dependencies &amp; Gates ({packTasks.length})
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Configure task duration in working days, weight percentages, predecessor DAG links, quality gates, and automated store/handover hooks.
                  </p>
                </div>
                {!isReadOnlyGlobal && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    onClick={() =>
                      setPackTasks((prev) => [
                        ...prev,
                        createDefaultPackTask(packCode, prev.length, '0.00'),
                      ])
                    }
                  >
                    <Plus className="size-3.5" />
                    Add Task
                  </Button>
                )}
              </div>

              <div className="space-y-2.5">
                {packTasks.map((task, idx) => {
                  const dependencyOptions: SearchableSelectOption[] = packTasks
                    .filter((other) => other.localId !== task.localId && other.code.trim().length > 0)
                    .map((other) => ({
                      value: other.code.trim(),
                      label: `${other.code.trim()} — ${other.title || 'Untitled'}`,
                    }));

                  return (
                    <div
                      key={task.localId}
                      className={cn(
                        'space-y-2.5 rounded-md border border-border bg-card p-3',
                        !task.isActive && 'bg-muted/30 opacity-75',
                      )}
                    >
                      {/* Tier 1: Primary Task Row */}
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="flex h-9 items-center pr-1">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span>
                                <Checkbox
                                  aria-label={`Toggle task ${task.code} active`}
                                  checked={task.isActive}
                                  disabled={isReadOnlyGlobal}
                                  onCheckedChange={(checked) =>
                                    setPackTasks((prev) =>
                                      prev.map((t, i) =>
                                        i === idx
                                          ? { ...t, isActive: checked === true }
                                          : t,
                                      ),
                                    )
                                  }
                                />
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>Active in new projects</TooltipContent>
                          </Tooltip>
                        </div>

                        <div className="w-24 space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Code
                          </Label>
                          <Input
                            className="h-9 font-mono text-xs uppercase"
                            value={task.code}
                            disabled={isReadOnlyGlobal}
                            onChange={(e) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? {
                                        ...t,
                                        code: e.target.value.toUpperCase(),
                                      }
                                    : t,
                                ),
                              )
                            }
                          />
                        </div>

                        <div className="min-w-44 flex-1 space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Task Title *
                          </Label>
                          <Input
                            className="h-9 text-xs"
                            value={task.title}
                            disabled={isReadOnlyGlobal}
                            onChange={(e) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx ? { ...t, title: e.target.value } : t,
                                ),
                              )
                            }
                          />
                        </div>

                        <div className="w-32 space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Type
                          </Label>
                          <Select
                            value={task.taskType}
                            disabled={isReadOnlyGlobal}
                            onValueChange={(val) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? {
                                        ...t,
                                        taskType: val as EditablePackTask['taskType'],
                                        requiredTestTypes:
                                          val === 'quality_gate'
                                            ? t.requiredTestTypes
                                            : [],
                                      }
                                    : t,
                                ),
                              )
                            }
                          >
                            <SelectTrigger className="h-9 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {TASK_TYPE_OPTIONS.map((opt) => (
                                <SelectItem
                                  key={opt.value}
                                  value={opt.value}
                                  className="text-xs"
                                >
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="w-36 space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Default Role
                          </Label>
                          <Select
                            value={task.defaultRole ?? '__none__'}
                            disabled={isReadOnlyGlobal}
                            onValueChange={(val) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? {
                                        ...t,
                                        defaultRole:
                                          val === '__none__' ? null : val,
                                      }
                                    : t,
                                ),
                              )
                            }
                          >
                            <SelectTrigger className="h-9 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {DEFAULT_ROLE_OPTIONS.map((opt) => (
                                <SelectItem
                                  key={opt.value}
                                  value={opt.value}
                                  className="text-xs"
                                >
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="w-20 space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Days
                          </Label>
                          <Input
                            type="number"
                            min={1}
                            max={365}
                            className="h-9 text-right font-mono text-xs tabular-nums"
                            value={task.durationDays}
                            disabled={isReadOnlyGlobal}
                            onChange={(e) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? {
                                        ...t,
                                        durationDays: Math.max(
                                          1,
                                          Number(e.target.value) || 1,
                                        ),
                                      }
                                    : t,
                                ),
                              )
                            }
                          />
                        </div>

                        <div className="w-24 space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Weight %
                          </Label>
                          <Input
                            type="number"
                            step="0.01"
                            className="h-9 text-right font-mono text-xs tabular-nums"
                            value={task.defaultWeightage}
                            disabled={isReadOnlyGlobal}
                            onChange={(e) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? { ...t, defaultWeightage: e.target.value }
                                    : t,
                                ),
                              )
                            }
                          />
                        </div>

                        {!isReadOnlyGlobal && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span>
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-9 text-muted-foreground hover:text-destructive"
                                  aria-label={`Remove task ${task.code}`}
                                  disabled={packTasks.length <= 1}
                                  onClick={() =>
                                    setPackTasks((prev) =>
                                      prev.filter((_, i) => i !== idx),
                                    )
                                  }
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>Remove task</TooltipContent>
                          </Tooltip>
                        )}
                      </div>

                      {/* Tier 2: Subtle Metadata Row */}
                      <div className="grid gap-3 border-t border-border/60 pt-2.5 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Depends On
                          </Label>
                          <SearchableMultiSelect
                            values={task.dependsOnTaskCodes}
                            onValuesChange={(nextDeps) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? { ...t, dependsOnTaskCodes: nextDeps }
                                    : t,
                                ),
                              )
                            }
                            options={dependencyOptions}
                            placeholder="None"
                            searchPlaceholder="Search task code..."
                            emptyText="No other tasks in pack."
                            disabled={isReadOnlyGlobal}
                            triggerClassName="h-8 text-xs"
                          />
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Required Tests (Quality Gate)
                          </Label>
                          <SearchableMultiSelect
                            values={task.requiredTestTypes}
                            onValuesChange={(nextTests) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? { ...t, requiredTestTypes: nextTests }
                                    : t,
                                ),
                              )
                            }
                            options={PROTOCOL_TEST_TYPE_OPTIONS}
                            placeholder={
                              task.taskType === 'quality_gate'
                                ? 'Select protocols...'
                                : 'Only for quality_gate tasks'
                            }
                            searchPlaceholder="Search protocol test..."
                            disabled={
                              isReadOnlyGlobal || task.taskType !== 'quality_gate'
                            }
                            triggerClassName="h-8 text-xs"
                          />
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            Auto-Hook
                          </Label>
                          <Select
                            value={task.autoHookType ?? '__none__'}
                            disabled={isReadOnlyGlobal}
                            onValueChange={(val) =>
                              setPackTasks((prev) =>
                                prev.map((t, i) =>
                                  i === idx
                                    ? {
                                        ...t,
                                        autoHookType:
                                          val === '__none__' ? null : val,
                                      }
                                    : t,
                                ),
                              )
                            }
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {AUTO_HOOK_OPTIONS.map((opt) => (
                                <SelectItem
                                  key={opt.value}
                                  value={opt.value}
                                  className="text-xs"
                                >
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs text-muted-foreground">
                            External Wait Party
                          </Label>
                          <div className="flex h-8 items-center gap-2">
                            <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                              <Checkbox
                                checked={task.isExternalWait}
                                disabled={isReadOnlyGlobal}
                                onCheckedChange={(checked) =>
                                  setPackTasks((prev) =>
                                    prev.map((t, i) =>
                                      i === idx
                                        ? {
                                            ...t,
                                            isExternalWait: checked === true,
                                            externalWaitParty:
                                              checked === true
                                                ? t.externalWaitParty || 'client'
                                                : null,
                                          }
                                        : t,
                                    ),
                                  )
                                }
                              />
                              <span>External Wait</span>
                            </label>
                            {task.isExternalWait && (
                              <Select
                                value={task.externalWaitParty ?? 'client'}
                                disabled={isReadOnlyGlobal}
                                onValueChange={(val) =>
                                  setPackTasks((prev) =>
                                    prev.map((t, i) =>
                                      i === idx
                                        ? { ...t, externalWaitParty: val }
                                        : t,
                                    ),
                                  )
                                }
                              >
                                <SelectTrigger className="h-8 flex-1 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {EXTERNAL_PARTY_OPTIONS.map((opt) => (
                                    <SelectItem
                                      key={opt.value}
                                      value={opt.value}
                                      className="text-xs"
                                    >
                                      {opt.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          <SheetFooter className="shrink-0 flex-row flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-6 py-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span
                className={cn(
                  'font-mono font-semibold tabular-nums',
                  isExactWeight100
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-destructive',
                )}
              >
                Weight Sum: {weightSum.toFixed(2)}%
              </span>
              {!isReadOnlyGlobal && !isExactWeight100 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() =>
                    setPackTasks((prev) => normalizeSystemPackTasks(prev))
                  }
                >
                  Normalize to 100%
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => {
                  setSheetMode('closed');
                  setSelectedPack(null);
                }}
              >
                {isReadOnlyGlobal ? 'Close' : 'Cancel'}
              </Button>
              {!isReadOnlyGlobal && canManage && (
                <Button
                  type="button"
                  size="sm"
                  className="h-9 text-xs"
                  disabled={saveMutation.isPending || !packName.trim()}
                  onClick={() => {
                    setFormError(null);
                    saveMutation.mutate();
                  }}
                >
                  {saveMutation.isPending && (
                    <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  )}
                  {sheetMode === 'create' ? 'Create System Pack' : 'Save Template'}
                </Button>
              )}
            </div>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Compact Delete / Archive Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Remove System Pack?
            </DialogTitle>
            <DialogDescription className="text-xs">
              {deleteTarget
                ? `Remove "${deleteTarget.name}" (${deleteTarget.code}). Unused custom packs are deleted permanently; packs already applied on projects are deactivated.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="h-9 text-xs"
              disabled={deleteMutation.isPending || !deleteTarget}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              {deleteMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Confirm Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
