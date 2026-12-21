import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Package } from 'lucide-react';
import { toast } from 'sonner';
import {
  amcStockAvailabilityQuery,
  consumeAmcSpare,
  type AmcContractType,
  type AmcLookups,
} from '@/api/amc';
import { getApiErrorMessage } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { formatAmcInr } from './amcFormat';

type SpareConsumerFieldsProps = {
  contractId: string;
  contractType: AmcContractType;
  target: { visitId?: string; ticketId?: string };
  warehouses: AmcLookups['warehouses'];
  items: AmcLookups['items'];
  resetKey?: string;
  onConsumed?: () => void;
};

export function SpareConsumerFields({
  contractId,
  contractType,
  target,
  warehouses,
  items,
  resetKey,
  onConsumed,
}: SpareConsumerFieldsProps) {
  const queryClient = useQueryClient();
  const [warehouseId, setWarehouseId] = useState('');
  const [itemId, setItemId] = useState('');
  const [brandOfferingId, setBrandOfferingId] = useState<string>('auto');
  const [quantity, setQuantity] = useState('1');
  const [unitRate, setUnitRate] = useState('');

  useEffect(() => {
    setWarehouseId('');
    setItemId('');
    setBrandOfferingId('auto');
    setQuantity('1');
    setUnitRate('');
  }, [resetKey]);

  const stockQuery = useQuery(amcStockAvailabilityQuery(warehouseId, itemId));
  const offerings = stockQuery.data?.offerings ?? [];

  useEffect(() => {
    if (!warehouseId || !itemId) {
      setBrandOfferingId('auto');
      return;
    }
    if (offerings.length === 1) {
      const only = offerings[0]!;
      setBrandOfferingId(only.brandOfferingId ?? 'null');
      if (!unitRate && Number(only.unitRate) > 0) {
        setUnitRate(only.unitRate);
      }
    } else if (offerings.length > 1) {
      setBrandOfferingId((prev) =>
        offerings.some((o) => (o.brandOfferingId ?? 'null') === prev)
          ? prev
          : 'auto',
      );
    }
  }, [warehouseId, itemId, offerings]);

  const selectedOffering = offerings.find(
    (o) => (o.brandOfferingId ?? 'null') === brandOfferingId,
  );

  const consumeMutation = useMutation({
    mutationFn: () => {
      const resolvedOfferingId =
        brandOfferingId === 'auto'
          ? undefined
          : brandOfferingId === 'null'
            ? null
            : brandOfferingId;
      return consumeAmcSpare({
        amcContractId: contractId,
        ...target,
        warehouseId,
        itemId,
        ...(resolvedOfferingId !== undefined
          ? { brandOfferingId: resolvedOfferingId }
          : {}),
        quantity,
        ...(unitRate.trim() ? { unitRate: unitRate.trim() } : {}),
      });
    },
    onSuccess: (c) => {
      queryClient.invalidateQueries({ queryKey: ['amc'] });
      toast.success(
        c.isBillable
          ? 'Spare consumed from warehouse and flagged Ready for Invoicing.'
          : 'Spare consumed from warehouse (Covered under Comprehensive AMC).',
      );
      setQuantity('1');
      setUnitRate('');
      setBrandOfferingId('auto');
      onConsumed?.();
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Could not consume spare part from stock.'),
      );
    },
  });

  const nonProjectWarehouses = warehouses.filter(
    (w) => w.warehouseType !== 'project_site_store',
  );

  return (
    <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Package className="size-3.5 text-primary" />
          Consume Spare Parts from MAIN Warehouse
        </p>
        <Badge variant="outline" className="text-xs">
          {contractType === 'non_comprehensive'
            ? 'Billable Extra'
            : 'Covered under AMC'}
        </Badge>
      </div>

      <div className="grid gap-2.5 sm:grid-cols-2">
        <div className="space-y-1">
          <Label className="text-xs">Warehouse</Label>
          <SearchableSelect
            value={warehouseId}
            onValueChange={(v) => {
              setWarehouseId(v);
              setBrandOfferingId('auto');
              setUnitRate('');
            }}
            options={nonProjectWarehouses.map((w) => ({
              value: w.id,
              label: `${w.code} — ${w.name}`,
            }))}
            placeholder="Select warehouse..."
            searchPlaceholder="Search warehouses..."
            triggerClassName="h-9 text-xs"
          />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Spare Part Item</Label>
          <SearchableSelect
            value={itemId}
            onValueChange={(v) => {
              setItemId(v);
              setBrandOfferingId('auto');
              setUnitRate('');
            }}
            options={items.map((it) => ({
              value: it.id,
              label: `${it.code} — ${it.name} (${it.unitSymbol})`,
            }))}
            placeholder="Select item..."
            searchPlaceholder="Search spare part..."
            triggerClassName="h-9 text-xs"
          />
        </div>

        {warehouseId && itemId && (
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">Brand Offering / Stock Lot</Label>
            {stockQuery.isLoading ? (
              <p className="text-xs text-muted-foreground">
                Checking MAIN warehouse stock availability…
              </p>
            ) : offerings.length === 0 ? (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">
                  No free available stock in MAIN location for this warehouse +
                  item combination.
                </AlertDescription>
              </Alert>
            ) : (
              <Select
                value={brandOfferingId}
                onValueChange={(val) => {
                  setBrandOfferingId(val);
                  const found = offerings.find(
                    (o) => (o.brandOfferingId ?? 'null') === val,
                  );
                  if (found && Number(found.unitRate) > 0) {
                    setUnitRate(found.unitRate);
                  }
                }}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Choose brand offering..." />
                </SelectTrigger>
                <SelectContent>
                  {offerings.length > 1 && (
                    <SelectItem value="auto" className="text-xs">
                      Auto (unbranded or preferred if sufficient)
                    </SelectItem>
                  )}
                  {offerings.map((o) => {
                    const key = o.brandOfferingId ?? 'null';
                    return (
                      <SelectItem key={key} value={key} className="text-xs">
                        {o.brandName}
                        {o.manufacturerModel ? ` (${o.manufacturerModel})` : ''}{' '}
                        — Free: {Number(o.freeAvailable).toFixed(2)} · Rate:{' '}
                        {formatAmcInr(o.unitRate)}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            )}
            {selectedOffering && (
              <p className="text-xs text-muted-foreground">
                Supply: {formatAmcInr(selectedOffering.supplyRate)} · Labour:{' '}
                {formatAmcInr(selectedOffering.labourRate)} · Misc:{' '}
                {formatAmcInr(selectedOffering.miscellaneousRate)}
              </p>
            )}
          </div>
        )}

        <div className="space-y-1">
          <Label className="text-xs">Quantity</Label>
          <Input
            className="h-9 font-mono text-xs tabular-nums"
            placeholder="Qty"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Unit Rate Override (Optional)</Label>
          <Input
            className="h-9 font-mono text-xs tabular-nums"
            placeholder="Auto from rate card"
            value={unitRate}
            onChange={(e) => setUnitRate(e.target.value)}
          />
        </div>
      </div>

      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="h-9 w-full text-xs"
        disabled={
          consumeMutation.isPending ||
          !warehouseId ||
          !itemId ||
          offerings.length === 0 ||
          !(Number(quantity) > 0)
        }
        onClick={() => consumeMutation.mutate()}
      >
        {consumeMutation.isPending && (
          <Loader2 className="mr-1.5 size-3.5 animate-spin" />
        )}
        Deduct Spare & Record Consumption
      </Button>
    </div>
  );
}

export function ConsumeSpareSheet({
  open,
  onOpenChange,
  contractId,
  contractType,
  targetLabel,
  target,
  warehouses,
  items,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contractId: string;
  contractType: AmcContractType;
  targetLabel: string;
  target: { visitId?: string; ticketId?: string } | null;
  warehouses: AmcLookups['warehouses'];
  items: AmcLookups['items'];
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" size="md">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Package className="size-4 text-primary" />
            Consume Spare Part
          </SheetTitle>
          <SheetDescription>
            Issue spare parts from MAIN warehouse stock against {targetLabel}.
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          {target && (
            <SpareConsumerFields
              contractId={contractId}
              contractType={contractType}
              target={target}
              warehouses={warehouses}
              items={items}
              resetKey={`${open}-${target.visitId ?? ''}-${target.ticketId ?? ''}`}
              onConsumed={() => onOpenChange(false)}
            />
          )}
        </SheetBody>
        <SheetFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
