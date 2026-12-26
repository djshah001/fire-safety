import { useQuery } from '@tanstack/react-query';
import { projectLocationsQuery } from '@/api/projects';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export interface ProjectLocationPickerProps {
  projectId?: string;
  structureId: string | null | undefined;
  floorId: string | null | undefined;
  onChange: (next: { projectStructureId: string | null; projectFloorId: string | null }) => void;
  disabled?: boolean;
  compact?: boolean;
}

export function ProjectLocationPicker({
  projectId,
  structureId,
  floorId,
  onChange,
  disabled,
  compact,
}: ProjectLocationPickerProps) {
  const locationsQuery = useQuery(projectLocationsQuery(projectId));
  const structures = (locationsQuery.data?.structures ?? []).filter((s) => s.isInScope);

  if (locationsQuery.isSuccess && structures.length === 0) {
    return null;
  }

  const selectedStructure = structures.find((s) => s.id === structureId);
  const floors = selectedStructure
    ? selectedStructure.floors
        .filter((f) => f.isInScope)
        .sort((a, b) => b.levelIndex - a.levelIndex)
    : [];

  return (
    <div className={compact ? 'grid grid-cols-2 gap-2' : 'grid grid-cols-1 gap-3 sm:grid-cols-2'}>
      <div className="space-y-1">
        <Label className="text-xs font-medium">Tower / Block</Label>
        <Select
          disabled={disabled || locationsQuery.isPending}
          value={structureId ?? '__site_wide__'}
          onValueChange={(val) => {
            if (val === '__site_wide__') {
              onChange({ projectStructureId: null, projectFloorId: null });
            } else {
              onChange({ projectStructureId: val, projectFloorId: null });
            }
          }}
        >
          <SelectTrigger className={compact ? 'h-8 text-xs' : 'h-9 text-xs'}>
            <SelectValue placeholder="Site-Wide / Common" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__site_wide__">Site-Wide / Common</SelectItem>
            {structures.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.nameSnapshot}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs font-medium">Floor / Level</Label>
        <Select
          disabled={disabled || !selectedStructure || floors.length === 0}
          value={floorId ?? '__all_floors__'}
          onValueChange={(val) => {
            onChange({
              projectStructureId: structureId ?? null,
              projectFloorId: val === '__all_floors__' ? null : val,
            });
          }}
        >
          <SelectTrigger className={compact ? 'h-8 text-xs' : 'h-9 text-xs'}>
            <SelectValue
              placeholder={selectedStructure ? 'All / Structure-Wide' : 'Select tower first'}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all_floors__">All / Structure-Wide</SelectItem>
            {floors.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.nameSnapshot}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
