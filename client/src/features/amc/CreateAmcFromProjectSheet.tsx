import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  amcProjectImportPreviewQuery,
  createAmcFromProject,
  type AmcBillingFrequency,
  type AmcContractType,
  type AmcProjectPreviewAsset,
  type AmcVisitFrequency,
} from '@/api/amc';
import { getApiErrorMessage } from '@/api/client';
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
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { formatAmcLabel } from './amcFormat';

type SelectableAsset = AmcProjectPreviewAsset & {
  key: string;
  selected: boolean;
};

export function CreateAmcFromProjectSheet({
  projectId,
  projectNumber,
  open,
  onOpenChange,
}: {
  projectId: string;
  projectNumber: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const today = new Date().toISOString().slice(0, 10);
  const oneYearEnd = (() => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() + 1);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  })();

  const [contractType, setContractType] =
    useState<AmcContractType>('comprehensive');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(oneYearEnd);
  const [visitFrequency, setVisitFrequency] =
    useState<AmcVisitFrequency>('quarterly');
  const [billingFrequency, setBillingFrequency] =
    useState<AmcBillingFrequency>('quarterly');
  const [contractValue, setContractValue] = useState('48000.00');
  const [termsNotes, setTermsNotes] = useState('');
  const [previewAssets, setPreviewAssets] = useState<SelectableAsset[]>([]);

  const previewQuery = useQuery(
    amcProjectImportPreviewQuery(projectId, open),
  );

  useEffect(() => {
    if (!open) return;
    if (previewQuery.data?.assets) {
      setPreviewAssets(
        previewQuery.data.assets.map((asset, idx) => ({
          ...asset,
          key: `${asset.itemId ?? 'custom'}-${idx}`,
          selected: true,
        })),
      );
    }
  }, [open, previewQuery.data]);

  const selectedAssets = previewAssets.filter((a) => a.selected);

  const mutation = useMutation({
    mutationFn: () =>
      createAmcFromProject(projectId, {
        contractType,
        startDate,
        endDate,
        visitFrequency,
        billingFrequency,
        contractValue,
        termsNotes: termsNotes.trim() || null,
        assets: selectedAssets.map((a) => ({
          itemId: a.itemId,
          assetName: a.assetName.trim(),
          assetCategory: a.assetCategory,
          brandMake: a.brandMake,
          modelSerialNo: a.modelSerialNo,
          locationTag: a.locationTag,
          quantity: Number(a.quantity) > 0 ? Number(a.quantity) : 1,
        })),
      }),
    onSuccess: (contract) => {
      queryClient.invalidateQueries({ queryKey: ['amc'] });
      toast.success(
        `Created draft AMC ${contract.amcNumber} with ${contract.assets.length} imported equipment item(s).`,
      );
      onOpenChange(false);
      navigate(`/amc/contracts/${contract.id}`);
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not create AMC contract.'));
    },
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" size="lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-primary" />
            Create AMC Contract from {projectNumber}
          </SheetTitle>
          <SheetDescription>
            Configure terms and review the filtered equipment list from the
            project quotation. Non-equipment UOMs and bundled accessories are
            automatically excluded.
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-semibold">Contract Coverage</Label>
              <Select
                value={contractType}
                onValueChange={(val) => setContractType(val as AmcContractType)}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="comprehensive" className="text-xs">
                    Comprehensive (PM Visits + Labour + Spares Included)
                  </SelectItem>
                  <SelectItem value="non_comprehensive" className="text-xs">
                    Non-Comprehensive (PM & Labour Only; Spares Billed Extra)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Start Date</Label>
              <Input
                type="date"
                className="h-9 font-mono text-xs"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">End Date</Label>
              <Input
                type="date"
                className="h-9 font-mono text-xs"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">PM Visit Frequency</Label>
              <Select
                value={visitFrequency}
                onValueChange={(val) =>
                  setVisitFrequency(val as AmcVisitFrequency)
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly" className="text-xs">
                    Monthly (12 visits / yr)
                  </SelectItem>
                  <SelectItem value="quarterly" className="text-xs">
                    Quarterly (4 visits / yr)
                  </SelectItem>
                  <SelectItem value="half_yearly" className="text-xs">
                    Half-Yearly (2 visits / yr)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Billing Frequency</Label>
              <Select
                value={billingFrequency}
                onValueChange={(val) =>
                  setBillingFrequency(val as AmcBillingFrequency)
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="upfront" className="text-xs">
                    Upfront (Single Invoice)
                  </SelectItem>
                  <SelectItem value="quarterly" className="text-xs">
                    Quarterly Installments
                  </SelectItem>
                  <SelectItem value="half_yearly" className="text-xs">
                    Half-Yearly Installments
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-semibold">
                Annual Contract Value (INR)
              </Label>
              <Input
                className="h-9 font-mono text-xs tabular-nums"
                value={contractValue}
                onChange={(e) => setContractValue(e.target.value)}
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-semibold">Terms / Notes</Label>
              <Textarea
                rows={2}
                className="text-xs"
                placeholder="SLA response times, working hours, exclusions..."
                value={termsNotes}
                onChange={(e) => setTermsNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2.5 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold">
                  Imported Equipment Preview
                </h3>
                <p className="text-xs text-muted-foreground">
                  Uncheck items to exclude or adjust names/quantities before
                  creating the AMC draft.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {previewAssets.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      const allSelected =
                        selectedAssets.length === previewAssets.length;
                      setPreviewAssets(
                        previewAssets.map((a) => ({
                          ...a,
                          selected: !allSelected,
                        })),
                      );
                    }}
                  >
                    {selectedAssets.length === previewAssets.length
                      ? 'Deselect All'
                      : 'Select All'}
                  </Button>
                )}
                <Badge variant="outline" className="font-mono text-xs">
                  {selectedAssets.length} / {previewAssets.length} selected
                </Badge>
              </div>
            </div>

            {previewQuery.isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : previewAssets.length === 0 ? (
              <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">
                No eligible equipment lines detected in the project quotation.
                You can add assets manually after creating the draft contract.
              </p>
            ) : (
              <div className="space-y-2">
                {previewAssets.map((asset, idx) => (
                  <div
                    key={asset.key}
                    className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5"
                  >
                    <Checkbox
                      checked={asset.selected}
                      onCheckedChange={(checked) => {
                        const next = [...previewAssets];
                        next[idx] = { ...asset, selected: Boolean(checked) };
                        setPreviewAssets(next);
                      }}
                    />
                    <div className="min-w-44 flex-1 space-y-1">
                      <Input
                        className="h-8 text-xs font-medium"
                        value={asset.assetName}
                        disabled={!asset.selected}
                        onChange={(e) => {
                          const next = [...previewAssets];
                          next[idx] = { ...asset, assetName: e.target.value };
                          setPreviewAssets(next);
                        }}
                      />
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <Badge variant="outline" className="text-xs">
                          {formatAmcLabel(asset.assetCategory)}
                        </Badge>
                        {asset.brandMake && <span>{asset.brandMake}</span>}
                        {asset.modelSerialNo && (
                          <span className="font-mono">{asset.modelSerialNo}</span>
                        )}
                      </div>
                    </div>
                    <div className="w-24 space-y-0.5">
                      <Label className="text-xs text-muted-foreground">
                        Qty {asset.unitSymbol ? `(${asset.unitSymbol})` : ''}
                      </Label>
                      <Input
                        type="number"
                        min={0.01}
                        step="any"
                        disabled={!asset.selected}
                        className="h-8 font-mono text-xs tabular-nums"
                        value={asset.quantity}
                        onChange={(e) => {
                          const next = [...previewAssets];
                          next[idx] = {
                            ...asset,
                            quantity: Number(e.target.value) || 1,
                          };
                          setPreviewAssets(next);
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </SheetBody>

        <SheetFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={mutation.isPending || endDate <= startDate}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending && (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            )}
            Create Draft AMC ({selectedAssets.length} Asset
            {selectedAssets.length === 1 ? '' : 's'})
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
