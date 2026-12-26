import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Check, PackageCheck, Truck } from 'lucide-react';
import { getApiErrorMessage } from '@/api/client';
import {
  createGoodsReceipt,
  type PurchaseOrder,
  type PurchaseOrderLine,
} from '@/api/purchaseOrders';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface GoodsReceiptSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  purchaseOrder: PurchaseOrder;
  lines: PurchaseOrderLine[];
  canApproveOverdelivery?: boolean;
}

export function GoodsReceiptSheet({
  open,
  onOpenChange,
  purchaseOrder,
  lines,
  canApproveOverdelivery = false,
}: GoodsReceiptSheetProps) {
  const queryClient = useQueryClient();
  const today = new Date().toISOString().split('T')[0]!;

  const [challanNumber, setChallanNumber] = useState('');
  const [challanDate, setChallanDate] = useState(today);
  const [deliveryLocation, setDeliveryLocation] = useState(
    purchaseOrder.deliveryLocation || '',
  );
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [transporterName, setTransporterName] = useState('');
  const [notes, setNotes] = useState('');

  // Initial remaining balances
  const [deliveredQtys, setDeliveredQtys] = useState<Record<string, string>>({});
  const [inspectNow, setInspectNow] = useState(true);
  const [rejectedQtys, setRejectedQtys] = useState<Record<string, string>>({});
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [excessReasons, setExcessReasons] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    challanNumber?: string;
    challanDate?: string;
    deliveryLocation?: string;
  }>({});

  const hasAnyExcess = lines.some((line) => {
    const rem = Math.max(0, Number(line.quantity) - Number(line.receivedQuantity));
    const del = deliveredQtys[line.id] !== undefined ? Number(deliveredQtys[line.id]) : rem;
    return del > rem;
  });

  const mutation = useMutation({
    mutationFn: async () => {
      setFormError(null);
      const nextFieldErrors: {
        challanNumber?: string;
        challanDate?: string;
        deliveryLocation?: string;
      } = {};
      if (!challanNumber.trim()) {
        nextFieldErrors.challanNumber = 'Vendor Challan / Delivery Doc # is required.';
      }
      if (!challanDate) {
        nextFieldErrors.challanDate = 'Challan Date is required.';
      }
      const effectiveLocation = deliveryLocation.trim() || purchaseOrder.deliveryLocation || '';
      if (effectiveLocation.trim().length < 3) {
        nextFieldErrors.deliveryLocation = 'Delivery Site / Location must be at least 3 characters.';
      }
      setFieldErrors(nextFieldErrors);
      if (Object.keys(nextFieldErrors).length > 0) {
        const firstMsg = Object.values(nextFieldErrors).join(' ');
        setFormError(firstMsg);
        throw new Error(firstMsg);
      }

      const receiptLines = lines
        .map((line) => {
          const rem = Math.max(
            0,
            Number(line.quantity) - Number(line.receivedQuantity),
          );
          const del = deliveredQtys[line.id] !== undefined ? deliveredQtys[line.id] : String(rem);
          const delNum = Number(del);
          if (Number.isNaN(delNum) || delNum <= 0) return null;

          const isExcess = delNum > rem;
          const excessReason = excessReasons[line.id]?.trim();
          if (isExcess) {
            if (!canApproveOverdelivery) {
              throw new Error(
                `Delivered quantity exceeds remaining balance for "${line.itemName}". Purchase Manager approval is required.`,
              );
            }
            if (!excessReason) {
              throw new Error(
                `Overdelivery exception reason is required for "${line.itemName}".`,
              );
            }
          }

          const rej = inspectNow && rejectedQtys[line.id] ? Number(rejectedQtys[line.id]) : 0;
          if (Number.isNaN(rej) || rej < 0 || rej > delNum) {
            throw new Error(
              `Rejected quantity must be between 0 and ${delNum} for "${line.itemName}".`,
            );
          }
          const acc = inspectNow ? Math.max(0, delNum - rej) : 0;

          if (rej > 0 && !rejectionReasons[line.id]?.trim()) {
            throw new Error(`Rejection reason is required for line "${line.itemName}" with rejected quantity.`);
          }

          return {
            purchaseOrderLineId: line.id,
            deliveredQuantity: delNum.toFixed(4),
            acceptedQuantity: inspectNow ? acc.toFixed(4) : undefined,
            rejectedQuantity: inspectNow && rej > 0 ? rej.toFixed(4) : undefined,
            rejectionReason: inspectNow && rej > 0 ? rejectionReasons[line.id] : undefined,
            excessApprovalReason: isExcess ? excessReason : undefined,
          };
        })
        .filter(Boolean);

      if (receiptLines.length === 0) {
        throw new Error('At least one item must have a positive delivered quantity.');
      }

      return createGoodsReceipt(purchaseOrder.id, {
        vendorChallanNumber: challanNumber.trim(),
        vendorChallanDate: challanDate,
        deliveryLocation: effectiveLocation.trim(),
        vehicleNumber: vehicleNumber.trim() || undefined,
        transporterName: transporterName.trim() || undefined,
        notes: notes.trim() || undefined,
        lines: receiptLines as never,
      });
    },
    onSuccess: (data) => {
      toast.success(`Goods Receipt ${data.grnNumber} recorded successfully!`);
      setFormError(null);
      setFieldErrors({});
      queryClient.invalidateQueries({
        queryKey: ['procurement', 'purchase-orders', purchaseOrder.id],
      });
      queryClient.invalidateQueries({
        queryKey: ['procurement', 'purchase-orders'],
      });
      onOpenChange(false);
      resetForm();
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err);
      setFormError(msg);
      toast.error(msg);
    },
  });

  const resetForm = () => {
    setChallanNumber('');
    setChallanDate(today);
    setVehicleNumber('');
    setTransporterName('');
    setNotes('');
    setDeliveredQtys({});
    setRejectedQtys({});
    setRejectionReasons({});
    setExcessReasons({});
    setFormError(null);
    setFieldErrors({});
  };

  const activeErrorMessage =
    formError ?? (mutation.isError ? getApiErrorMessage(mutation.error) : null);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setFormError(null);
          setFieldErrors({});
        }
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="right"
        className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-3xl"
      >
        <SheetHeader>
          <div className="flex items-center gap-2">
            <div className="grid size-9 place-items-center rounded-lg bg-primary/10 text-primary">
              <Truck className="size-5" />
            </div>
            <div>
              <SheetTitle className="text-xl">Record Goods Receipt (GRN)</SheetTitle>
              <SheetDescription className="text-xs">
                PO: <strong>{purchaseOrder.poNumber}</strong> · Vendor: {purchaseOrder.vendorName}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <SheetBody className="space-y-5 pt-5">
          {activeErrorMessage && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle className="text-xs font-semibold">
                Unable to Save Goods Receipt
              </AlertTitle>
              <AlertDescription className="text-xs">
                {activeErrorMessage}
              </AlertDescription>
            </Alert>
          )}

          {/* Challan & Logistics Information */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label
                htmlFor="challanNo"
                className={cn(fieldErrors.challanNumber && 'text-destructive')}
              >
                Vendor Challan / Delivery Doc # <span className="text-destructive">*</span>
              </Label>
              <Input
                id="challanNo"
                placeholder="e.g. DC-2026-9042"
                className={cn(
                  fieldErrors.challanNumber &&
                    'border-destructive focus-visible:ring-destructive',
                )}
                value={challanNumber}
                onChange={(e) => {
                  setChallanNumber(e.target.value);
                  if (fieldErrors.challanNumber && e.target.value.trim()) {
                    setFieldErrors((prev) => ({ ...prev, challanNumber: undefined }));
                  }
                }}
                required
              />
              {fieldErrors.challanNumber && (
                <p className="text-[11px] text-destructive">{fieldErrors.challanNumber}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label
                htmlFor="challanDate"
                className={cn(fieldErrors.challanDate && 'text-destructive')}
              >
                Challan Date <span className="text-destructive">*</span>
              </Label>
              <Input
                id="challanDate"
                type="date"
                className={cn(
                  fieldErrors.challanDate &&
                    'border-destructive focus-visible:ring-destructive',
                )}
                value={challanDate}
                onChange={(e) => {
                  setChallanDate(e.target.value);
                  if (fieldErrors.challanDate && e.target.value) {
                    setFieldErrors((prev) => ({ ...prev, challanDate: undefined }));
                  }
                }}
                required
              />
              {fieldErrors.challanDate && (
                <p className="text-[11px] text-destructive">{fieldErrors.challanDate}</p>
              )}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label
                htmlFor="delLoc"
                className={cn(fieldErrors.deliveryLocation && 'text-destructive')}
              >
                Delivery Site / Location <span className="text-destructive">*</span>
              </Label>
              <Input
                id="delLoc"
                className={cn(
                  fieldErrors.deliveryLocation &&
                    'border-destructive focus-visible:ring-destructive',
                )}
                value={deliveryLocation}
                onChange={(e) => {
                  setDeliveryLocation(e.target.value);
                  if (fieldErrors.deliveryLocation && e.target.value.trim().length >= 3) {
                    setFieldErrors((prev) => ({ ...prev, deliveryLocation: undefined }));
                  }
                }}
                placeholder="Site address or warehouse location"
              />
              {fieldErrors.deliveryLocation && (
                <p className="text-[11px] text-destructive">{fieldErrors.deliveryLocation}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="vehicle">Vehicle Number (Optional)</Label>
              <Input
                id="vehicle"
                placeholder="e.g. GJ-01-AB-1234"
                value={vehicleNumber}
                onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="transporter">Transporter Name (Optional)</Label>
              <Input
                id="transporter"
                placeholder="e.g. VRL Logistics"
                value={transporterName}
                onChange={(e) => setTransporterName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="notes">Remarks / Delivery Notes (Optional)</Label>
              <Textarea
                id="notes"
                placeholder="Optional delivery notes or package seal numbers"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
              />
            </div>
          </div>

          {/* Inspect on Arrival toggle */}
          <div className="flex items-center justify-between rounded-lg border bg-muted/30 p-3">
            <div className="space-y-0.5">
              <Label className="text-sm font-semibold">Immediate Inspection on Arrival</Label>
              <p className="text-xs text-muted-foreground">
                Accept delivered quantities now, or record delivery first and inspect later.
              </p>
            </div>
            <Button
              type="button"
              variant={inspectNow ? 'default' : 'outline'}
              size="sm"
              onClick={() => setInspectNow(!inspectNow)}
            >
              {inspectNow ? (
                <>
                  <Check className="mr-1.5 size-3.5" /> Inspecting Now
                </>
              ) : (
                'Receive Only'
              )}
            </Button>
          </div>

          {/* Overdelivery warning banner */}
          {hasAnyExcess && !canApproveOverdelivery && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertTitle>Overdelivery Blocked</AlertTitle>
              <AlertDescription>
                One or more lines exceed remaining ordered PO quantities. Only an independent Purchase Manager or System Administrator can approve an excess delivery exception.
              </AlertDescription>
            </Alert>
          )}

          {/* Line Items List */}
          <div className="space-y-3">
            <Label className="text-sm font-semibold">Shipment Line Items</Label>
            <div className="space-y-3">
              {lines.map((line) => {
                const ordered = Number(line.quantity);
                const received = Number(line.receivedQuantity);
                const remaining = Math.max(0, ordered - received);
                const currentDel =
                  deliveredQtys[line.id] !== undefined
                    ? deliveredQtys[line.id]
                    : String(remaining);
                const currentDelNum = Number(currentDel) || 0;
                const excessQty = Math.max(0, currentDelNum - remaining);
                const isExcess = excessQty > 0;
                const currentRej = rejectedQtys[line.id] ?? '0';

                return (
                  <Card key={line.id} className="border shadow-2xs">
                    <CardHeader className="p-4 pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <CardTitle className="text-sm font-semibold">
                            {line.lineNumber}. {line.itemName}
                          </CardTitle>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <span>Code: {line.itemCode}</span>
                            <span>·</span>
                            <Badge variant="outline" className="text-[10px]">
                              Make: {line.brandOffered}
                            </Badge>
                            {isExcess && (
                              <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px]">
                                +{excessQty.toFixed(4)} Excess Overdelivery
                              </Badge>
                            )}
                          </div>
                        </div>
                        <div className="text-right text-xs">
                          <span className="font-semibold text-foreground">
                            {remaining} {line.unitSymbol}
                          </span>
                          <span className="text-muted-foreground"> remaining</span>
                          <div className="text-[11px] text-muted-foreground">
                            (Ordered: {ordered} · Recd: {received})
                          </div>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="p-4 pt-2">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Delivered Quantity ({line.unitSymbol})</Label>
                          <Input
                            type="text"
                            inputMode="decimal"
                            className="h-9 font-mono text-xs tabular-nums"
                            value={currentDel}
                            onChange={(e) =>
                              setDeliveredQtys((prev) => ({
                                ...prev,
                                [line.id]: e.target.value,
                              }))
                            }
                          />
                        </div>

                        {inspectNow && (
                          <div className="space-y-1">
                            <Label className="text-xs">Rejected Quantity ({line.unitSymbol})</Label>
                            <Input
                              type="text"
                              inputMode="decimal"
                              className="h-9 font-mono text-xs tabular-nums"
                              value={currentRej}
                              onChange={(e) =>
                                setRejectedQtys((prev) => ({
                                  ...prev,
                                  [line.id]: e.target.value,
                                }))
                              }
                            />
                          </div>
                        )}

                        {isExcess && (
                          <div className="space-y-1 sm:col-span-2">
                            <Label className="text-xs text-amber-700 dark:text-amber-300">
                              Overdelivery Exception Reason (Manager Approval Required){' '}
                              <span className="text-destructive">*</span>
                            </Label>
                            <Input
                              disabled={!canApproveOverdelivery}
                              placeholder="e.g. Standard 6m pipe cut length tolerance accepted"
                              value={excessReasons[line.id] ?? ''}
                              onChange={(e) =>
                                setExcessReasons((prev) => ({
                                  ...prev,
                                  [line.id]: e.target.value,
                                }))
                              }
                              required={canApproveOverdelivery}
                            />
                          </div>
                        )}

                        {inspectNow && Number(currentRej) > 0 && (
                          <div className="space-y-1 sm:col-span-2">
                            <Label className="text-xs text-destructive">
                              Rejection Reason <span className="text-destructive">*</span>
                            </Label>
                            <Input
                              placeholder="e.g. Physical damage in transit, specifications mismatch"
                              value={rejectionReasons[line.id] ?? ''}
                              onChange={(e) =>
                                setRejectionReasons((prev) => ({
                                  ...prev,
                                  [line.id]: e.target.value,
                                }))
                              }
                              required
                            />
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        </SheetBody>

        <SheetFooter className="sm:justify-between">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || (hasAnyExcess && !canApproveOverdelivery)}
            className="gap-2"
          >
            <PackageCheck className="size-4" />
            {mutation.isPending ? 'Recording Delivery…' : 'Confirm & Save GRN'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

