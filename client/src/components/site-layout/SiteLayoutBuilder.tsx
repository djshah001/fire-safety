import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Factory,
  Layers,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  cloneSiteStructure,
  createSiteFloor,
  deleteSiteFloor,
  deleteSiteStructure,
  generateSiteLayout,
  siteLayoutQuery,
  updateSiteFloor,
  updateSiteStructure,
  verifySiteLayout,
  type FloorType,
  type GenerateSiteLayoutInput,
  type SiteLayoutStatus,
  type SiteType,
  type StructureType,
} from '@/api/siteLayout';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

export type StagedFloor = {
  localId: string;
  name: string;
  floorType: FloorType;
  levelIndex: number;
};

export type StagedStructure = {
  localId: string;
  name: string;
  structureType: StructureType;
  notes?: string;
  floors: StagedFloor[];
};

const STRUCTURE_TYPE_LABELS: Record<StructureType, string> = {
  tower: 'Tower',
  wing: 'Wing',
  block: 'Block',
  shed: 'Shed',
  podium: 'Podium',
  utility: 'Utility',
  yard: 'Yard',
};

const FLOOR_TYPE_LABELS: Record<FloorType, string> = {
  basement: 'Basement',
  stilt: 'Stilt',
  lower_ground: 'Lower Ground',
  ground: 'Ground',
  podium: 'Podium',
  mezzanine: 'Mezzanine',
  typical: 'Typical',
  refuge: 'Refuge',
  service: 'Service',
  terrace: 'Terrace',
  roof: 'Roof',
  open_yard: 'Open Yard',
};

const STATUS_BADGE: Record<SiteLayoutStatus, { label: string; className: string }> = {
  pending: {
    label: 'Layout Pending',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  draft: {
    label: 'Draft',
    className: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  verified: {
    label: 'CAD Verified',
    className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  not_applicable: {
    label: 'No Building Layout Needed',
    className: 'border-zinc-500/40 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300',
  },
};

function ordinalFloorName(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th Floor`;
  switch (n % 10) {
    case 1:
      return `${n}st Floor`;
    case 2:
      return `${n}nd Floor`;
    case 3:
      return `${n}rd Floor`;
    default:
      return `${n}th Floor`;
  }
}

function alphaSuffix(index: number): string {
  let n = index;
  let result = '';
  do {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return result;
}

function shortFloorChip(floor: { name: string; floorType: FloorType; levelIndex: number }): string {
  if (floor.floorType === 'basement') return `B${Math.abs(floor.levelIndex)}`;
  if (floor.floorType === 'ground') return 'G';
  if (floor.floorType === 'stilt') return 'Stilt';
  if (floor.floorType === 'terrace') return 'Terrace';
  if (floor.floorType === 'roof') return 'Roof';
  if (floor.floorType === 'mezzanine') return 'Mezz';
  if (floor.floorType === 'refuge') return `${floor.levelIndex}F (Ref)`;
  if (floor.floorType === 'typical') return `${floor.levelIndex}F`;
  return floor.name;
}

function sanitizeDigits(value: string): string {
  return value.replace(/[^0-9]/g, '');
}

function buildPreviewHighRise(params: {
  baseName: string;
  count: number;
  namingStyle: 'alpha' | 'numeric';
  structureType: StructureType;
  basements: number;
  hasStilt: boolean;
  hasGround: boolean;
  podiums: number;
  typicalFloors: number;
  refugeFloors: number[];
  hasTerrace: boolean;
}): StagedStructure[] {
  const refugeSet = new Set(params.refugeFloors);
  const templateFloors: Array<Omit<StagedFloor, 'localId'>> = [];
  for (let b = params.basements; b >= 1; b--) {
    templateFloors.push({ name: `Basement ${b}`, floorType: 'basement', levelIndex: -b });
  }
  if (params.hasStilt) {
    templateFloors.push({ name: 'Stilt', floorType: 'stilt', levelIndex: 0 });
  }
  if (params.hasGround) {
    templateFloors.push({ name: 'Ground Floor', floorType: 'ground', levelIndex: 0 });
  }
  for (let p = 1; p <= params.podiums; p++) {
    templateFloors.push({
      name: params.podiums === 1 ? 'Podium' : `Podium ${p}`,
      floorType: 'podium',
      levelIndex: p,
    });
  }
  for (let f = 1; f <= params.typicalFloors; f++) {
    const isRefuge = refugeSet.has(f);
    templateFloors.push({
      name: isRefuge ? `${ordinalFloorName(f)} (Refuge)` : ordinalFloorName(f),
      floorType: isRefuge ? 'refuge' : 'typical',
      levelIndex: params.podiums + f,
    });
  }
  if (params.hasTerrace) {
    templateFloors.push({ name: 'Terrace', floorType: 'terrace', levelIndex: 999 });
  }
  if (templateFloors.length === 0) {
    templateFloors.push({ name: 'Ground Floor', floorType: 'ground', levelIndex: 0 });
  }

  const base = params.baseName.trim() || 'Tower';
  const list: StagedStructure[] = [];
  for (let i = 0; i < params.count; i++) {
    const suffix = params.namingStyle === 'numeric' ? String(i + 1) : alphaSuffix(i);
    const name = params.count === 1 && base.toLowerCase().includes(suffix.toLowerCase()) ? base : `${base} ${suffix}`;
    list.push({
      localId: `staged-s-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      structureType: params.structureType,
      floors: templateFloors.map((fl, fIdx) => ({
        ...fl,
        localId: `staged-f-${Date.now()}-${i}-${fIdx}-${Math.random().toString(36).slice(2, 6)}`,
      })),
    });
  }
  return list;
}

export function stagedStructuresToLayoutInput(
  structures: StagedStructure[],
): GenerateSiteLayoutInput | undefined {
  if (structures.length === 0) return undefined;
  return {
    mode: 'explicit',
    structures: structures.map((s) => ({
      name: s.name,
      structureType: s.structureType,
      notes: s.notes,
      floors: s.floors.map((f) => ({
        name: f.name,
        floorType: f.floorType,
        levelIndex: f.levelIndex,
      })),
    })),
  };
}

export interface SiteLayoutBuilderProps {
  mode: 'staged' | 'live';
  siteId?: string | null;
  siteType?: SiteType;
  initialEstimatedTowers?: number | null;
  initialEstimatedFloors?: number | null;
  onStagedChange?: (structures: StagedStructure[], input: GenerateSiteLayoutInput | undefined) => void;
  onLayoutChanged?: () => void;
}

export function SiteLayoutBuilder({
  mode,
  siteId,
  siteType = 'commercial',
  initialEstimatedTowers,
  initialEstimatedFloors,
  onStagedChange,
  onLayoutChanged,
}: SiteLayoutBuilderProps) {
  const queryClient = useQueryClient();
  const isIndustrialDefault = siteType === 'industrial' || siteType === 'warehouse';
  const [presetTab, setPresetTab] = useState<'high_rise' | 'industrial'>(
    isIndustrialDefault ? 'industrial' : 'high_rise',
  );

  // Generator form state (all numeric inputs as clean strings with inputMode="numeric")
  const [baseName, setBaseName] = useState('Tower');
  const [towerCountStr, setTowerCountStr] = useState(
    initialEstimatedTowers ? String(initialEstimatedTowers) : '1',
  );
  const [namingStyle, setNamingStyle] = useState<'alpha' | 'numeric'>('alpha');
  const [structureType, setStructureType] = useState<StructureType>('tower');
  const [basementsStr, setBasementsStr] = useState('0');
  const [hasStilt, setHasStilt] = useState(false);
  const [hasGround, setHasGround] = useState(true);
  const [podiumsStr, setPodiumsStr] = useState('0');
  const [typicalFloorsStr, setTypicalFloorsStr] = useState(
    initialEstimatedFloors ? String(initialEstimatedFloors) : '10',
  );
  const [refugeFloorsStr, setRefugeFloorsStr] = useState('');
  const [hasTerrace, setHasTerrace] = useState(true);

  // Staged mode state
  const [stagedStructures, setStagedStructures] = useState<StagedStructure[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [addingFloorToId, setAddingFloorToId] = useState<string | null>(null);
  const [newFloorName, setNewFloorName] = useState('');
  const [newFloorType, setNewFloorType] = useState<FloorType>('typical');
  const [newFloorLevelStr, setNewFloorLevelStr] = useState('1');
  const [editingFloorId, setEditingFloorId] = useState<string | null>(null);
  const [editingFloorName, setEditingFloorName] = useState('');

  // Live query
  const liveQuery = useQuery({
    ...siteLayoutQuery(siteId),
    enabled: mode === 'live' && Boolean(siteId),
  });

  useEffect(() => {
    if (mode === 'staged') {
      onStagedChange?.(stagedStructures, stagedStructuresToLayoutInput(stagedStructures));
    }
  }, [mode, stagedStructures, onStagedChange]);

  const parsedCounts = useMemo(() => {
    const count = Math.min(20, Math.max(1, Number(towerCountStr || '1')));
    const basements = Math.min(5, Math.max(0, Number(basementsStr || '0')));
    const podiums = Math.min(5, Math.max(0, Number(podiumsStr || '0')));
    const typicalFloors = Math.min(80, Math.max(0, Number(typicalFloorsStr || '0')));
    const refugeFloors = refugeFloorsStr
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 80);
    return { count, basements, podiums, typicalFloors, refugeFloors };
  }, [towerCountStr, basementsStr, podiumsStr, typicalFloorsStr, refugeFloorsStr]);

  const previewPlan = useMemo(
    () =>
      buildPreviewHighRise({
        baseName,
        ...parsedCounts,
        namingStyle,
        structureType,
        hasStilt,
        hasGround,
        hasTerrace,
      }),
    [baseName, parsedCounts, namingStyle, structureType, hasStilt, hasGround, hasTerrace],
  );

  const invalidateLive = async () => {
    if (!siteId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['crm', 'site-layout', siteId] }),
      queryClient.invalidateQueries({ queryKey: ['crm', 'customer'] }),
      queryClient.invalidateQueries({ queryKey: ['projects'] }),
    ]);
    onLayoutChanged?.();
  };

  const generateMutation = useMutation({
    mutationFn: async (input: GenerateSiteLayoutInput) => {
      if (!siteId) throw new Error('Site ID missing');
      return generateSiteLayout(siteId, input);
    },
    onSuccess: async (res) => {
      await invalidateLive();
      toast.success(`Added ${res.addedStructures} structure(s) and ${res.addedFloors} floor(s).`);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const verifyMutation = useMutation({
    mutationFn: async (status: 'verified' | 'not_applicable') => {
      if (!siteId) throw new Error('Site ID missing');
      return verifySiteLayout(siteId, status);
    },
    onSuccess: async (res) => {
      await invalidateLive();
      toast.success(
        res.layoutStatus === 'verified'
          ? 'Building layout marked as CAD Verified.'
          : 'Site marked as No Building Layout Needed.',
      );
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const cloneMutation = useMutation({
    mutationFn: async ({ structureId, targetName }: { structureId: string; targetName: string }) => {
      if (!siteId) throw new Error('Site ID missing');
      return cloneSiteStructure(siteId, structureId, [targetName]);
    },
    onSuccess: async () => {
      await invalidateLive();
      toast.success('Structure cloned with all floors.');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteStructureMutation = useMutation({
    mutationFn: async (structureId: string) => {
      if (!siteId) throw new Error('Site ID missing');
      return deleteSiteStructure(siteId, structureId);
    },
    onSuccess: async () => {
      await invalidateLive();
      toast.success('Structure deleted.');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const archiveStructureMutation = useMutation({
    mutationFn: async ({ id, expectedVersion, status }: { id: string; expectedVersion: number; status: 'active' | 'archived' }) => {
      if (!siteId) throw new Error('Site ID missing');
      return updateSiteStructure(siteId, id, { expectedVersion, status });
    },
    onSuccess: async () => {
      await invalidateLive();
      toast.success('Structure updated.');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const addFloorMutation = useMutation({
    mutationFn: async ({ structureId, name, floorType, levelIndex }: { structureId: string; name: string; floorType: FloorType; levelIndex: number }) => {
      if (!siteId) throw new Error('Site ID missing');
      return createSiteFloor(siteId, structureId, { name, floorType, levelIndex });
    },
    onSuccess: async () => {
      await invalidateLive();
      setAddingFloorToId(null);
      setNewFloorName('');
      toast.success('Floor added.');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const updateFloorMutation = useMutation({
    mutationFn: async ({ floorId, expectedVersion, name, status }: { floorId: string; expectedVersion: number; name?: string; status?: 'active' | 'archived' }) => {
      if (!siteId) throw new Error('Site ID missing');
      return updateSiteFloor(siteId, floorId, { expectedVersion, name, status });
    },
    onSuccess: async () => {
      await invalidateLive();
      setEditingFloorId(null);
      toast.success('Floor updated.');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteFloorMutation = useMutation({
    mutationFn: async (floorId: string) => {
      if (!siteId) throw new Error('Site ID missing');
      return deleteSiteFloor(siteId, floorId);
    },
    onSuccess: async () => {
      await invalidateLive();
      toast.success('Floor deleted.');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const liveData = liveQuery.data;
  const canWrite = mode === 'staged' ? true : Boolean(liveData?.capabilities.canWrite);
  const canVerify = mode === 'live' && Boolean(liveData?.capabilities.canVerify);
  const isLockedForSales = mode === 'live' && Boolean(liveData?.capabilities.isLockedForSales);
  const layoutStatus: SiteLayoutStatus =
    mode === 'live'
      ? (liveData?.summary.layoutStatus ?? 'pending')
      : stagedStructures.length > 0
        ? 'draft'
        : 'pending';

  const displayStructures = useMemo(() => {
    if (mode === 'staged') {
      return stagedStructures.map((s) => ({
        id: s.localId,
        name: s.name,
        structureType: s.structureType,
        status: 'active' as const,
        rowVersion: 1,
        canDelete: true,
        floors: [...s.floors]
          .sort((a, b) => b.levelIndex - a.levelIndex)
          .map((f) => ({
            id: f.localId,
            name: f.name,
            floorType: f.floorType,
            levelIndex: f.levelIndex,
            status: 'active' as const,
            rowVersion: 1,
            canDelete: true,
          })),
      }));
    }
    return (liveData?.structures ?? [])
      .filter((s) => s.status === 'active')
      .map((s) => ({
        ...s,
        floors: [...s.floors]
          .filter((f) => f.status === 'active')
          .sort((a, b) => b.levelIndex - a.levelIndex),
      }));
  }, [mode, stagedStructures, liveData]);

  const totalStructuresCount = displayStructures.length;
  const totalTowersCount = displayStructures.filter(
    (s) => s.structureType === 'tower' || s.structureType === 'wing' || s.structureType === 'block',
  ).length;
  const totalFloorsCount = displayStructures.reduce((sum, s) => sum + s.floors.length, 0);

  const handleGenerateHighRise = () => {
    if (mode === 'staged') {
      const existingNames = new Set(stagedStructures.map((s) => s.name.trim().toLowerCase()));
      const nonConflicting = previewPlan.filter(
        (s) => !existingNames.has(s.name.trim().toLowerCase()),
      );
      if (nonConflicting.length === 0) {
        toast.error('Structures with these names are already in the list.');
        return;
      }
      setStagedStructures((prev) => [...prev, ...nonConflicting]);
      toast.success(`Added ${nonConflicting.length} structure(s) to staged layout.`);
      return;
    }
    generateMutation.mutate({
      mode: 'high_rise',
      baseName: baseName.trim() || 'Tower',
      count: parsedCounts.count,
      namingStyle,
      structureType,
      basements: parsedCounts.basements,
      hasStilt,
      hasGround,
      podiums: parsedCounts.podiums,
      typicalFloors: parsedCounts.typicalFloors,
      refugeFloors: parsedCounts.refugeFloors,
      hasTerrace,
      replaceExisting: false,
    });
  };

  const handleQuickIndustrial = (preset: {
    name: string;
    structureType: StructureType;
    floors: number;
    hasMezzanine?: boolean;
    hasRoof?: boolean;
  }) => {
    const existingNames = new Set(displayStructures.map((s) => s.name.trim().toLowerCase()));
    let candidateName = preset.name;
    let idx = 2;
    while (existingNames.has(candidateName.toLowerCase())) {
      candidateName = `${preset.name} ${idx++}`;
    }

    if (mode === 'staged') {
      const floors: StagedFloor[] = [
        {
          localId: `staged-f-${Date.now()}-0`,
          name: preset.structureType === 'yard' ? 'Open Yard' : 'Ground Floor',
          floorType: preset.structureType === 'yard' ? 'open_yard' : 'ground',
          levelIndex: 0,
        },
      ];
      if (preset.hasMezzanine) {
        floors.push({
          localId: `staged-f-${Date.now()}-m`,
          name: 'Mezzanine',
          floorType: 'mezzanine',
          levelIndex: 1,
        });
      }
      for (let f = 1; f < preset.floors; f++) {
        floors.push({
          localId: `staged-f-${Date.now()}-${f}`,
          name: ordinalFloorName(f),
          floorType: 'typical',
          levelIndex: (preset.hasMezzanine ? 1 : 0) + f,
        });
      }
      if (preset.hasRoof) {
        floors.push({
          localId: `staged-f-${Date.now()}-r`,
          name: 'Roof',
          floorType: 'roof',
          levelIndex: 999,
        });
      }
      setStagedStructures((prev) => [
        ...prev,
        {
          localId: `staged-s-${Date.now()}`,
          name: candidateName,
          structureType: preset.structureType,
          floors,
        },
      ]);
      return;
    }

    generateMutation.mutate({
      mode: 'industrial',
      blocks: [{ ...preset, name: candidateName }],
      replaceExisting: false,
    });
  };

  const statusMeta = STATUS_BADGE[layoutStatus];

  return (
    <div className="space-y-4">
      {/* Top Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Layers className="size-4 text-primary" />
          <span className="text-xs font-semibold text-foreground">
            {totalStructuresCount === 0
              ? 'No structures defined yet'
              : `${totalTowersCount > 0 ? `${totalTowersCount} Tower${totalTowersCount === 1 ? '' : 's'}` : `${totalStructuresCount} Structure${totalStructuresCount === 1 ? '' : 's'}`} · ${totalFloorsCount} Level${totalFloorsCount === 1 ? '' : 's'}`}
          </span>
          <Badge variant="outline" className={cn('text-[11px] font-medium', statusMeta.className)}>
            {statusMeta.label}
          </Badge>
        </div>

        {canVerify && layoutStatus !== 'verified' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {totalStructuresCount > 0 && (
              <Button
                type="button"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                disabled={verifyMutation.isPending}
                onClick={() => verifyMutation.mutate('verified')}
              >
                <ShieldCheck className="size-3.5" />
                Verify Layout (CAD Checked)
              </Button>
            )}
            {totalStructuresCount === 0 && layoutStatus !== 'not_applicable' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={verifyMutation.isPending}
                onClick={() => verifyMutation.mutate('not_applicable')}
              >
                Mark No Building Layout Needed
              </Button>
            )}
          </div>
        )}
      </div>

      {isLockedForSales && (
        <Alert>
          <Lock className="size-4" />
          <AlertDescription className="text-xs">
            Building layout is CAD-verified or active in project execution. Ask Design Head, Project Manager, or Admin to update.
          </AlertDescription>
        </Alert>
      )}

      {/* Generator Panel */}
      {canWrite && (
        <div className="rounded-lg border bg-card p-3.5 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={presetTab === 'high_rise' ? 'default' : 'outline'}
              className="h-7 gap-1.5 text-xs"
              onClick={() => setPresetTab('high_rise')}
            >
              <Building2 className="size-3.5" />
              High-Rise / Towers
            </Button>
            <Button
              type="button"
              size="sm"
              variant={presetTab === 'industrial' ? 'default' : 'outline'}
              className="h-7 gap-1.5 text-xs"
              onClick={() => setPresetTab('industrial')}
            >
              <Factory className="size-3.5" />
              Industrial / Warehouse Quick-Add
            </Button>
          </div>

          {presetTab === 'high_rise' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium">Naming Prefix</Label>
                  <Input
                    value={baseName}
                    onChange={(e) => setBaseName(e.target.value)}
                    placeholder="Tower"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium">How Many Identical</Label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={towerCountStr}
                    onChange={(e) => setTowerCountStr(sanitizeDigits(e.target.value))}
                    placeholder="1"
                    className="h-8 font-mono text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium">Style</Label>
                  <Select value={namingStyle} onValueChange={(v) => setNamingStyle(v as 'alpha' | 'numeric')}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="alpha">A, B, C</SelectItem>
                      <SelectItem value="numeric">1, 2, 3</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium">Type</Label>
                  <Select value={structureType} onValueChange={(v) => setStructureType(v as StructureType)}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(STRUCTURE_TYPE_LABELS).map(([k, lbl]) => (
                        <SelectItem key={k} value={k}>
                          {lbl}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium">Basements</Label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={basementsStr}
                    onChange={(e) => setBasementsStr(sanitizeDigits(e.target.value))}
                    placeholder="0"
                    className="h-8 font-mono text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium">Typical Floors</Label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={typicalFloorsStr}
                    onChange={(e) => setTypicalFloorsStr(sanitizeDigits(e.target.value))}
                    placeholder="10"
                    className="h-8 font-mono text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] font-medium">Podiums</Label>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={podiumsStr}
                    onChange={(e) => setPodiumsStr(sanitizeDigits(e.target.value))}
                    placeholder="0"
                    className="h-8 font-mono text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1 col-span-2">
                  <Label className="text-[11px] font-medium">Refuge Floors (comma-separated)</Label>
                  <Input
                    value={refugeFloorsStr}
                    onChange={(e) => setRefugeFloorsStr(e.target.value)}
                    placeholder="e.g. 7, 14"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 col-span-2 sm:col-span-3 pt-4">
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <Checkbox checked={hasGround} onCheckedChange={(c) => setHasGround(Boolean(c))} />
                    <span>Ground</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <Checkbox checked={hasStilt} onCheckedChange={(c) => setHasStilt(Boolean(c))} />
                    <span>Stilt</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <Checkbox checked={hasTerrace} onCheckedChange={(c) => setHasTerrace(Boolean(c))} />
                    <span>Terrace</span>
                  </label>
                </div>
              </div>

              {/* Live Instant Preview Pill Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/40 px-3 py-2 text-xs">
                <span className="text-muted-foreground">
                  Will create:{' '}
                  <strong className="text-foreground">
                    {previewPlan.map((s) => s.name).slice(0, 4).join(', ')}
                    {previewPlan.length > 4 ? ` +${previewPlan.length - 4} more` : ''}
                  </strong>{' '}
                  · {previewPlan[0]?.floors.length ?? 0} levels each (
                  {shortFloorChip(previewPlan[0]!.floors[0]!)} →{' '}
                  {shortFloorChip(previewPlan[0]!.floors[previewPlan[0]!.floors.length - 1]!)}) ={' '}
                  <strong className="font-mono tabular-nums text-foreground">
                    {previewPlan.reduce((sum, s) => sum + s.floors.length, 0)}
                  </strong>{' '}
                  total
                </span>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  disabled={generateMutation.isPending}
                  onClick={handleGenerateHighRise}
                >
                  <Plus className="size-3.5" />
                  {generateMutation.isPending ? 'Generating…' : 'Generate'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {[
                { label: '+ Production Shed (Ground)', name: 'Production Shed', structureType: 'shed' as const, floors: 1 },
                { label: '+ Warehouse Shed', name: 'Warehouse Shed', structureType: 'shed' as const, floors: 1, hasMezzanine: true },
                { label: '+ Admin Block (G+2)', name: 'Admin Block', structureType: 'block' as const, floors: 3, hasRoof: true },
                { label: '+ Fire Pump House', name: 'Fire Pump House', structureType: 'utility' as const, floors: 1 },
                { label: '+ PESO / Tank Yard', name: 'Tank Yard', structureType: 'yard' as const, floors: 1 },
              ].map((preset) => (
                <Button
                  key={preset.label}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  disabled={generateMutation.isPending}
                  onClick={() => handleQuickIndustrial(preset)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Interactive Structure Cards */}
      {displayStructures.length > 0 && (
        <div className="space-y-2.5">
          {displayStructures.map((structure) => {
            const isExpanded = Boolean(expandedIds[structure.id]);
            return (
              <div key={structure.id} className="rounded-lg border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                  <button
                    type="button"
                    className="flex items-center gap-2 text-left"
                    onClick={() =>
                      setExpandedIds((prev) => ({ ...prev, [structure.id]: !isExpanded }))
                    }
                  >
                    {isExpanded ? (
                      <ChevronDown className="size-4 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-4 text-muted-foreground" />
                    )}
                    <span className="text-sm font-semibold text-foreground">{structure.name}</span>
                    <Badge variant="outline" className="text-[10px] font-normal">
                      {STRUCTURE_TYPE_LABELS[structure.structureType] ?? structure.structureType}
                    </Badge>
                    <Badge variant="secondary" className="font-mono text-[10px] tabular-nums">
                      {structure.floors.length} level{structure.floors.length === 1 ? '' : 's'}
                    </Badge>
                  </button>

                  {canWrite && (
                    <div className="flex flex-wrap items-center gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          const targetName = `${structure.name} Copy`;
                          if (mode === 'staged') {
                            setStagedStructures((prev) => [
                              ...prev,
                              {
                                localId: `staged-s-${Date.now()}`,
                                name: targetName,
                                structureType: structure.structureType,
                                floors: structure.floors.map((f, idx) => ({
                                  localId: `staged-f-${Date.now()}-${idx}`,
                                  name: f.name,
                                  floorType: f.floorType,
                                  levelIndex: f.levelIndex,
                                })),
                              },
                            ]);
                          } else {
                            cloneMutation.mutate({ structureId: structure.id, targetName });
                          }
                        }}
                      >
                        <Copy className="mr-1 size-3" />
                        Clone
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          setExpandedIds((prev) => ({ ...prev, [structure.id]: true }));
                          setAddingFloorToId(structure.id);
                          setNewFloorName('');
                          setNewFloorType('typical');
                          setNewFloorLevelStr('1');
                        }}
                      >
                        <Plus className="mr-1 size-3" />
                        Add Floor
                      </Button>
                      {structure.canDelete ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                          onClick={() => {
                            if (mode === 'staged') {
                              setStagedStructures((prev) => prev.filter((s) => s.localId !== structure.id));
                            } else {
                              deleteStructureMutation.mutate(structure.id);
                            }
                          }}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-muted-foreground"
                          onClick={() =>
                            archiveStructureMutation.mutate({
                              id: structure.id,
                              expectedVersion: structure.rowVersion,
                              status: 'archived',
                            })
                          }
                        >
                          Archive
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                {/* Compact horizontal floor chips */}
                {!isExpanded && structure.floors.length > 0 && (
                  <div className="flex flex-wrap gap-1 border-t bg-muted/10 px-3.5 py-2">
                    {[...structure.floors]
                      .sort((a, b) => a.levelIndex - b.levelIndex)
                      .map((fl) => (
                        <Badge
                          key={fl.id}
                          variant={fl.floorType === 'refuge' ? 'default' : 'outline'}
                          className="px-1.5 py-0 text-[10px] font-normal"
                        >
                          {shortFloorChip(fl)}
                        </Badge>
                      ))}
                  </div>
                )}

                {/* Expanded Top-Down Floor List */}
                {isExpanded && (
                  <div className="border-t px-3.5 py-2.5 space-y-2">
                    {addingFloorToId === structure.id && (
                      <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/20 p-2.5">
                        <div className="space-y-1 flex-1 min-w-[140px]">
                          <Label className="text-[11px]">Floor Name</Label>
                          <Input
                            value={newFloorName}
                            onChange={(e) => setNewFloorName(e.target.value)}
                            placeholder="e.g. 7th Floor (Refuge)"
                            className="h-8 text-xs"
                          />
                        </div>
                        <div className="space-y-1 w-32">
                          <Label className="text-[11px]">Type</Label>
                          <Select value={newFloorType} onValueChange={(v) => setNewFloorType(v as FloorType)}>
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.entries(FLOOR_TYPE_LABELS).map(([k, lbl]) => (
                                <SelectItem key={k} value={k}>
                                  {lbl}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1 w-24">
                          <Label className="text-[11px]">Level Index</Label>
                          <Input
                            type="text"
                            inputMode="numeric"
                            value={newFloorLevelStr}
                            onChange={(e) => setNewFloorLevelStr(e.target.value.replace(/[^0-9-]/g, ''))}
                            className="h-8 font-mono text-xs tabular-nums"
                          />
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          className="h-8 text-xs"
                          onClick={() => {
                            if (!newFloorName.trim()) return;
                            const lvl = Number(newFloorLevelStr || '0');
                            if (mode === 'staged') {
                              setStagedStructures((prev) =>
                                prev.map((s) =>
                                  s.localId === structure.id
                                    ? {
                                        ...s,
                                        floors: [
                                          ...s.floors,
                                          {
                                            localId: `staged-f-${Date.now()}`,
                                            name: newFloorName.trim(),
                                            floorType: newFloorType,
                                            levelIndex: Number.isFinite(lvl) ? lvl : 0,
                                          },
                                        ],
                                      }
                                    : s,
                                ),
                              );
                              setAddingFloorToId(null);
                              setNewFloorName('');
                            } else {
                              addFloorMutation.mutate({
                                structureId: structure.id,
                                name: newFloorName.trim(),
                                floorType: newFloorType,
                                levelIndex: Number.isFinite(lvl) ? lvl : 0,
                              });
                            }
                          }}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 text-xs"
                          onClick={() => setAddingFloorToId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    )}

                    <div className="divide-y rounded-md border">
                      {structure.floors.map((floor) => (
                        <div
                          key={floor.id}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-[11px] text-muted-foreground w-8 tabular-nums">
                              {floor.levelIndex}
                            </span>
                            {editingFloorId === floor.id ? (
                              <div className="flex items-center gap-1.5">
                                <Input
                                  value={editingFloorName}
                                  onChange={(e) => setEditingFloorName(e.target.value)}
                                  className="h-7 w-44 text-xs"
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => {
                                    if (!editingFloorName.trim()) return;
                                    if (mode === 'staged') {
                                      setStagedStructures((prev) =>
                                        prev.map((s) =>
                                          s.localId === structure.id
                                            ? {
                                                ...s,
                                                floors: s.floors.map((f) =>
                                                  f.localId === floor.id
                                                    ? { ...f, name: editingFloorName.trim() }
                                                    : f,
                                                ),
                                              }
                                            : s,
                                        ),
                                      );
                                      setEditingFloorId(null);
                                    } else {
                                      updateFloorMutation.mutate({
                                        floorId: floor.id,
                                        expectedVersion: floor.rowVersion,
                                        name: editingFloorName.trim(),
                                      });
                                    }
                                  }}
                                >
                                  <CheckCircle2 className="size-3.5" />
                                </Button>
                              </div>
                            ) : (
                              <span className="font-medium text-foreground truncate">{floor.name}</span>
                            )}
                            <Badge
                              variant={floor.floorType === 'refuge' ? 'default' : 'outline'}
                              className="text-[10px] font-normal"
                            >
                              {FLOOR_TYPE_LABELS[floor.floorType] ?? floor.floorType}
                            </Badge>
                          </div>

                          {canWrite && (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="size-6"
                                onClick={() => {
                                  setEditingFloorId(floor.id);
                                  setEditingFloorName(floor.name);
                                }}
                              >
                                <Pencil className="size-3" />
                              </Button>
                              {floor.canDelete ? (
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  className="size-6 text-destructive hover:text-destructive"
                                  onClick={() => {
                                    if (mode === 'staged') {
                                      setStagedStructures((prev) =>
                                        prev.map((s) =>
                                          s.localId === structure.id
                                            ? {
                                                ...s,
                                                floors: s.floors.filter((f) => f.localId !== floor.id),
                                              }
                                            : s,
                                        ),
                                      );
                                    } else {
                                      deleteFloorMutation.mutate(floor.id);
                                    }
                                  }}
                                >
                                  <Trash2 className="size-3" />
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 px-1.5 text-[11px] text-muted-foreground"
                                  onClick={() =>
                                    updateFloorMutation.mutate({
                                      floorId: floor.id,
                                      expectedVersion: floor.rowVersion,
                                      status: 'archived',
                                    })
                                  }
                                >
                                  Archive
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
