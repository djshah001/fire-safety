import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  executeCancellationSettlement,
  projectQuery,
  type SettlementLineInput,
} from '@/api/projects';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';

function computeLineTotal(line: SettlementLineInput): number {
  const taxable = Number(line.taxableAmount) || 0;
  const gst = Number(line.gstRatePercent) || 0;
  return taxable + (taxable * gst) / 100;
}

export function CancellationSettlementSheet({
  open,
  onOpenChange,
  projectId,
  projectNumber,
  expectedVersion,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectNumber: string;
  expectedVersion: number;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [workDoneLines, setWorkDoneLines] = useState<SettlementLineInput[]>([
    { description: 'Certified work executed prior to cancellation', taxableAmount: '0.00', gstRatePercent: '18.00' },
  ]);
  const [chargeLines, setChargeLines] = useState<SettlementLineInput[]>([]);

  const mutation = useMutation({
    mutationFn: () =>
      executeCancellationSettlement(projectId, {
        expectedVersion,
        reason: reason.trim(),
        notes: notes.trim() || undefined,
        workDoneLines,
        cancellationChargeLines: chargeLines,
      }),
    onSuccess: (res) => {
      const s = res.settlement;
      toast.success(
        `Project cancelled & settled (${s.settlementDocumentType.replace(/_/g, ' ')}, POs short-closed: ${s.shortClosedPoCount})`,
      );
      onOpenChange(false);
      queryClient.invalidateQueries({ queryKey: projectQuery(projectId).queryKey });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Cancellation settlement blocked'));
    },
  });

  const totalWorkDone = workDoneLines.reduce((acc, l) => acc + computeLineTotal(l), 0);
  const totalCharges = chargeLines.reduce((acc, l) => acc + computeLineTotal(l), 0);
  const grossSettlement = totalWorkDone + totalCharges;

  const updateLine = (
    setter: React.Dispatch<React.SetStateAction<SettlementLineInput[]>>,
    index: number,
    patch: Partial<SettlementLineInput>,
  ) => {
    setter((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl lg:max-w-4xl">
        <SheetHeader className="shrink-0 border-b px-6 py-4">
          <SheetTitle className="text-base font-semibold">
            Project Cancellation &amp; Final Settlement — {projectNumber}
          </SheetTitle>
          <SheetDescription className="text-xs">
            Requires zero in-transit DCs, zero open discrepancies, and zero leftover SITE stock.
            Automatically short-closes open POs, releases Store reservations, and issues Final
            Settlement Invoice or Credit Note against collected receipts.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <Alert>
            <AlertTitle className="text-xs font-semibold">Irreversible Lifecycle Settlement</AlertTitle>
            <AlertDescription className="text-xs">
              Net settlement = (Work Done + Cancellation Charges) minus Collected Receipts. Ensure all
              remaining site stock has been returned via accepted Site Return (RTN).
            </AlertDescription>
          </Alert>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Cancellation Reason *</Label>
            <Textarea
              rows={2}
              className="text-sm"
              placeholder="Client foreclosed contract / mutually agreed termination reference..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          {/* Work Done Lines */}
          <div className="space-y-2.5 rounded-lg border p-3.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Work Executed Value Lines (with editable GST %)
              </Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                onClick={() =>
                  setWorkDoneLines((prev) => [
                    ...prev,
                    { description: '', taxableAmount: '0.00', gstRatePercent: '18.00' },
                  ])
                }
              >
                <Plus className="size-3" />
                Add Line
              </Button>
            </div>
            {workDoneLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-5 space-y-1">
                  <Label className="text-xs">Description</Label>
                  <Input
                    className="h-8 text-xs"
                    value={line.description}
                    onChange={(e) => updateLine(setWorkDoneLines, idx, { description: e.target.value })}
                  />
                </div>
                <div className="col-span-2 space-y-1">
                  <Label className="text-xs">HSN/SAC</Label>
                  <Input
                    className="h-8 font-mono text-xs"
                    value={line.hsnSacCode ?? ''}
                    onChange={(e) => updateLine(setWorkDoneLines, idx, { hsnSacCode: e.target.value })}
                  />
                </div>
                <div className="col-span-2 space-y-1">
                  <Label className="text-xs">Taxable (₹)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    className="h-8 font-mono text-xs tabular-nums"
                    value={line.taxableAmount}
                    onChange={(e) => updateLine(setWorkDoneLines, idx, { taxableAmount: e.target.value })}
                  />
                </div>
                <div className="col-span-2 space-y-1">
                  <Label className="text-xs">GST %</Label>
                  <Input
                    type="number"
                    min="0"
                    max="28"
                    step="0.01"
                    className="h-8 font-mono text-xs tabular-nums"
                    value={line.gstRatePercent}
                    onChange={(e) => updateLine(setWorkDoneLines, idx, { gstRatePercent: e.target.value })}
                  />
                </div>
                <div className="col-span-1 flex justify-end">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8 text-muted-foreground hover:text-destructive"
                    onClick={() => setWorkDoneLines((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {/* Cancellation Charge Lines */}
          <div className="space-y-2.5 rounded-lg border p-3.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Cancellation / Demobilization Charges (Optional)
              </Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                onClick={() =>
                  setChargeLines((prev) => [
                    ...prev,
                    { description: 'Demobilization / Restocking Fee', taxableAmount: '0.00', gstRatePercent: '18.00' },
                  ])
                }
              >
                <Plus className="size-3" />
                Add Charge
              </Button>
            </div>
            {chargeLines.length === 0 ? (
              <p className="text-xs text-muted-foreground">No cancellation charges added.</p>
            ) : (
              chargeLines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-12 items-end gap-2">
                  <div className="col-span-5 space-y-1">
                    <Label className="text-xs">Description</Label>
                    <Input
                      className="h-8 text-xs"
                      value={line.description}
                      onChange={(e) => updateLine(setChargeLines, idx, { description: e.target.value })}
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <Label className="text-xs">HSN/SAC</Label>
                    <Input
                      className="h-8 font-mono text-xs"
                      value={line.hsnSacCode ?? ''}
                      onChange={(e) => updateLine(setChargeLines, idx, { hsnSacCode: e.target.value })}
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <Label className="text-xs">Taxable (₹)</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      className="h-8 font-mono text-xs tabular-nums"
                      value={line.taxableAmount}
                      onChange={(e) => updateLine(setChargeLines, idx, { taxableAmount: e.target.value })}
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <Label className="text-xs">GST %</Label>
                    <Input
                      type="number"
                      min="0"
                      max="28"
                      step="0.01"
                      className="h-8 font-mono text-xs tabular-nums"
                      value={line.gstRatePercent}
                      onChange={(e) => updateLine(setChargeLines, idx, { gstRatePercent: e.target.value })}
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-8 text-muted-foreground hover:text-destructive"
                      onClick={() => setChargeLines((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-muted/30 p-3 text-xs">
            <span>Gross Value Incl. GST (Before Receipt Deduction):</span>
            <span className="font-mono text-sm font-semibold tabular-nums">
              ₹{grossSettlement.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Settlement Notes (Optional)</Label>
            <Input
              className="h-9 text-xs"
              placeholder="Invoice/Credit note reference notes..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
          <Button variant="outline" size="sm" className="h-9 text-xs" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            className="h-9 text-xs"
            disabled={reason.trim().length < 5 || mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
            Settle &amp; Cancel Project
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
