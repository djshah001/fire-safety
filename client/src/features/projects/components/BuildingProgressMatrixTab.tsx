import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ClipboardList, Layers, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  projectLocationsQuery,
  syncProjectLocations,
  type ProjectLocationFloor,
} from '@/api/projects';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export function BuildingProgressMatrixTab({
  projectId,
  onSelectLocation,
}: {
  projectId: string;
  onSelectLocation?: (selection: {
    structureId: string;
    structureName: string;
    floorId: string;
    floorName: string;
  }) => void;
}) {
  const queryClient = useQueryClient();
  const locationsQuery = useQuery(projectLocationsQuery(projectId));
  const [selectedCell, setSelectedCell] = useState<{
    structureName: string;
    floor: ProjectLocationFloor;
  } | null>(null);

  const syncMutation = useMutation({
    mutationFn: () => syncProjectLocations(projectId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'locations'] });
      toast.success('Synced latest structures and floors from Site Layout.');
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const data = locationsQuery.data;
  const inScopeStructures = useMemo(
    () => (data?.structures ?? []).filter((s) => s.isInScope),
    [data],
  );

  // Unique level rows ordered top-down (highest levelIndex at top -> basements at bottom)
  const levelRows = useMemo(() => {
    const map = new Map<number, { levelIndex: number; label: string }>();
    for (const s of inScopeStructures) {
      for (const f of s.floors) {
        if (!f.isInScope) continue;
        if (!map.has(f.levelIndex)) {
          map.set(f.levelIndex, { levelIndex: f.levelIndex, label: f.nameSnapshot });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.levelIndex - a.levelIndex);
  }, [inScopeStructures]);

  if (locationsQuery.isPending) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-xs text-muted-foreground">
          Loading building progress matrix…
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3 border-b pb-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Layers className="size-4 text-primary" />
            Building Progress (Tower × Floor Matrix)
          </CardTitle>
          <CardDescription className="text-xs mt-0.5">
            {data?.summary.inScopeTowers
              ? `${data.summary.inScopeTowers} Tower${data.summary.inScopeTowers === 1 ? '' : 's'}`
              : `${data?.summary.inScopeStructures ?? 0} Structure${data?.summary.inScopeStructures === 1 ? '' : 's'}`}{' '}
            · {data?.summary.inScopeFloors ?? 0} In-Scope Floors
            {data && data.summary.siteStructuresCount > data.summary.inScopeStructures
              ? ` (of ${data.summary.siteStructuresCount} on Site)`
              : ''}
          </CardDescription>
        </div>

        {data?.canManageScope && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            disabled={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
          >
            <RefreshCw className={cn('size-3.5', syncMutation.isPending && 'animate-spin')} />
            Sync from Site Layout
          </Button>
        )}
      </CardHeader>

      <CardContent className="pt-5 space-y-4">
        {inScopeStructures.length === 0 ? (
          <div className="rounded-lg border border-dashed py-12 text-center text-xs text-muted-foreground">
            No building structures are in scope for this project yet.
            {data && data.summary.siteStructuresCount > 0 && data.canManageScope && (
              <div className="mt-3">
                <Button size="sm" variant="outline" onClick={() => syncMutation.mutate()}>
                  Pull Structures from Site Layout
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th className="sticky left-0 z-10 bg-muted/60 px-3 py-2.5 text-left font-semibold text-muted-foreground min-w-[140px]">
                    Level / Floor
                  </th>
                  {inScopeStructures.map((s) => (
                    <th
                      key={s.id}
                      className="px-3 py-2.5 text-left font-semibold text-foreground min-w-[170px] border-l"
                    >
                      {s.nameSnapshot}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {levelRows.map((row) => (
                  <tr key={row.levelIndex} className="hover:bg-muted/20">
                    <td className="sticky left-0 z-10 bg-background/95 px-3 py-2 font-medium text-foreground border-r">
                      {row.label}
                    </td>
                    {inScopeStructures.map((s) => {
                      const floor = s.floors.find(
                        (f) => f.isInScope && f.levelIndex === row.levelIndex,
                      );
                      if (!floor) {
                        return (
                          <td
                            key={s.id}
                            className="border-l bg-muted/10 px-3 py-2 text-center text-[11px] text-muted-foreground/50"
                          >
                            —
                          </td>
                        );
                      }
                      const { dprCount, openPunchCount, inspectionCount, verifiedTestCount } =
                        floor.metrics;
                      const isSelected = selectedCell?.floor.id === floor.id;
                      return (
                        <td key={s.id} className="border-l p-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCell({ structureName: s.nameSnapshot, floor });
                              onSelectLocation?.({
                                structureId: s.id,
                                structureName: s.nameSnapshot,
                                floorId: floor.id,
                                floorName: floor.nameSnapshot,
                              });
                            }}
                            className={cn(
                              'w-full rounded-md border p-2 text-left transition-colors hover:border-primary/50 hover:bg-primary/5',
                              isSelected && 'border-primary bg-primary/10',
                              openPunchCount > 0 && 'border-rose-500/40',
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-medium truncate">{floor.nameSnapshot}</span>
                              {verifiedTestCount > 0 && (
                                <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              <Badge
                                variant="secondary"
                                className="h-4 px-1 font-mono text-[10px] tabular-nums"
                              >
                                <ClipboardList className="mr-0.5 size-2.5" />
                                {dprCount}
                              </Badge>
                              {openPunchCount > 0 && (
                                <Badge
                                  variant="destructive"
                                  className="h-4 px-1 font-mono text-[10px] tabular-nums"
                                >
                                  <AlertTriangle className="mr-0.5 size-2.5" />
                                  {openPunchCount}
                                </Badge>
                              )}
                              {inspectionCount > 0 && (
                                <Badge
                                  variant="outline"
                                  className="h-4 px-1 font-mono text-[10px] tabular-nums"
                                >
                                  QC {inspectionCount}
                                </Badge>
                              )}
                            </div>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {selectedCell && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-4 py-3 text-xs">
            <div>
              <span className="font-semibold text-foreground">
                {selectedCell.structureName} → {selectedCell.floor.nameSnapshot}
              </span>
              <span className="ml-3 text-muted-foreground">
                DPRs: <strong className="font-mono">{selectedCell.floor.metrics.dprCount}</strong> ·
                MIRs: <strong className="font-mono">{selectedCell.floor.metrics.mirCount}</strong> ·
                Open Snags:{' '}
                <strong className="font-mono">{selectedCell.floor.metrics.openPunchCount}</strong> ·
                Inspections:{' '}
                <strong className="font-mono">{selectedCell.floor.metrics.inspectionCount}</strong> ·
                Verified Tests:{' '}
                <strong className="font-mono">{selectedCell.floor.metrics.verifiedTestCount}</strong>
              </span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
