import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { getApiErrorMessage } from '@/api/client';
import type { BoqCatalogItem } from '@/api/engineering';
import { resolveBoqDraftItem } from '@/api/boqImport';
import { CatalogItemCombobox } from '@/components/shared/CatalogItemCombobox';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchableSelect, type SearchableSelectOption } from '@/components/ui/searchable-select';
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

export type DraftLineResolveTarget = {
  lineId: string;
  itemCode: string;
  itemName: string;
  specification: string;
  unitId?: string;
  unitSymbol: string;
  tenderDescription?: string | null;
};

export function ResolveDraftCustomSheet({
  open,
  onOpenChange,
  jobId,
  boqId,
  boqRowVersion,
  target,
  catalogItems,
  categories,
  families,
  onResolved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  boqId: string;
  boqRowVersion?: number;
  target: DraftLineResolveTarget | null;
  catalogItems: BoqCatalogItem[];
  categories: Array<{ id: string; code: string; name: string }>;
  families?: Array<{ id: string; code: string; name: string; categoryId: string }>;
  onResolved: () => Promise<void> | void;
}) {
  const [mode, setMode] = useState<'remap_master' | 'promote_to_master'>('remap_master');
  const [masterItemId, setMasterItemId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [familyId, setFamilyId] = useState('');
  const [spec, setSpec] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    if (!target || !open) return;
    setMode('remap_master');
    setMasterItemId('');
    setCode(
      target.itemCode.startsWith('BOQ-') || target.itemCode.startsWith('IMP-')
        ? target.itemCode
        : `BOQ-${target.itemCode.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 42)}`,
    );
    setName(target.itemName);
    setCategoryId(categories[0]?.id ?? '');
    setFamilyId('');
    setSpec(target.tenderDescription || target.specification || '');
    setErrorBanner(null);
  }, [target, open, categories]);

  const categoryOptions: SearchableSelectOption[] = useMemo(
    () => categories.map((c) => ({ value: c.id, label: c.name, meta: c.code })),
    [categories],
  );
  const familyOptions: SearchableSelectOption[] = useMemo(
    () =>
      (families ?? [])
        .filter((family) => !categoryId || family.categoryId === categoryId)
        .map((family) => ({ value: family.id, label: family.name, meta: family.code })),
    [families, categoryId],
  );

  const mutation = useMutation({
    mutationFn: async () => {
      if (!target) throw new Error('No line selected.');
      if (mode === 'remap_master') {
        return resolveBoqDraftItem(jobId, boqId, target.lineId, {
          mode: 'remap_master',
          masterItemId,
          expectedBoqVersion: boqRowVersion,
        });
      }
      return resolveBoqDraftItem(jobId, boqId, target.lineId, {
        mode: 'promote_to_master',
        code: code.trim().toUpperCase(),
        name: name.trim(),
        categoryId,
        unitId: target.unitId,
        specification: spec.trim() || undefined,
        familyId: familyId || undefined,
        expectedBoqVersion: boqRowVersion,
      });
    },
    onSuccess: async () => {
      toast.success('Draft Custom item resolved to Master Catalog.');
      await onResolved();
      onOpenChange(false);
    },
    onError: (err) => setErrorBanner(getApiErrorMessage(err)),
  });

  if (!target) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-xl flex flex-col p-0">
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle className="text-base">Resolve Draft Custom Item</SheetTitle>
          <SheetDescription className="text-xs">
            Draft Custom items must be mapped to an existing Master Catalog item or promoted
            before quotation acceptance.
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {errorBanner && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription className="text-xs">{errorBanner}</AlertDescription>
            </Alert>
          )}

          <div className="rounded-md border bg-muted/30 p-3 space-y-1">
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="font-mono text-[10px]">
                {target.itemCode}
              </Badge>
              <Badge variant="outline" className="text-[10px]">
                {target.unitSymbol}
              </Badge>
            </div>
            <p className="text-xs font-medium">{target.itemName}</p>
            {target.tenderDescription && (
              <p className="text-[11px] text-muted-foreground whitespace-pre-wrap">
                {target.tenderDescription}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              variant={mode === 'remap_master' ? 'default' : 'outline'}
              onClick={() => setMode('remap_master')}
            >
              Map to Master Item
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === 'promote_to_master' ? 'default' : 'outline'}
              onClick={() => setMode('promote_to_master')}
            >
              Promote to Master Catalog
            </Button>
          </div>

          {mode === 'remap_master' ? (
            <div className="space-y-2">
              <Label className="text-xs">Target Master Item *</Label>
              <CatalogItemCombobox
                valueItemId={masterItemId || undefined}
                valueItemCode={catalogItems.find((i) => i.id === masterItemId)?.code}
                valueItemName={catalogItems.find((i) => i.id === masterItemId)?.name}
                valueUnitSymbol={catalogItems.find((i) => i.id === masterItemId)?.unitSymbol}
                catalogItems={catalogItems}
                placeholder="Search active Master Catalog by code, name, spec…"
                onSelectItem={(item) => setMasterItemId(item.id)}
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Master Item SKU / Code *</Label>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="e.g. PIPE-GI-B-150"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Master Item Name *</Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Category *</Label>
                <SearchableSelect
                  value={categoryId}
                  onValueChange={(value) => {
                    setCategoryId(value);
                    setFamilyId('');
                  }}
                  options={categoryOptions}
                  placeholder="Select category…"
                />
              </div>
              {familyOptions.length > 0 && (
                <div className="space-y-1.5">
                  <Label className="text-xs">Item Family (optional)</Label>
                  <SearchableSelect
                    value={familyId}
                    onValueChange={setFamilyId}
                    options={familyOptions}
                    placeholder="Join an existing family…"
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label className="text-xs">Specification</Label>
                <Textarea
                  rows={3}
                  value={spec}
                  onChange={(e) => setSpec(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
          )}
        </SheetBody>

        <SheetFooter className="border-t px-6 py-3">
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={
              mutation.isPending ||
              (mode === 'remap_master' ? !masterItemId : !code.trim() || !name.trim() || !categoryId)
            }
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
            )}
            Confirm Resolution
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
