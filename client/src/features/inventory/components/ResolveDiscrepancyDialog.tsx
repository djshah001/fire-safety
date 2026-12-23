import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { getApiErrorMessage } from "@/api/client";
import {
  resolveDeliveryDiscrepancy,
  type DiscrepancyResolutionType,
} from "@/api/inventory";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export type ResolveDiscrepancyTarget = {
  dcId: string;
  dcNumber: string;
  rowVersion?: number;
};

const RESOLUTION_OPTIONS: Array<{
  value: DiscrepancyResolutionType;
  label: string;
  description: string;
}> = [
  {
    value: "picking_error",
    label: "Picking Error (Never Loaded)",
    description:
      "Restocks usable MAIN warehouse stock. Use when items were missed during dispatch loading.",
  },
  {
    value: "replacement_dc",
    label: "Resend Replacement to Site",
    description:
      "Writes off transit loss & creates a replacement MIR (ready for dispatch if stocked, or awaiting purchase stock).",
  },
  {
    value: "write_off",
    label: "Transit Loss / Write-Off",
    description:
      "Writes off transit loss with no replacement (re-opens BOQ requestable capacity).",
  },
  {
    value: "return_damaged_to_store",
    label: "Return Damaged Goods to Store",
    description:
      "Moves broken items into Store Damaged/Quarantine (never usable MAIN stock).",
  },
];

export function ResolveDiscrepancyDialog({
  target,
  onOpenChange,
  onResolved,
}: {
  target: ResolveDiscrepancyTarget | null;
  onOpenChange: (open: boolean) => void;
  onResolved?: () => void;
}) {
  const queryClient = useQueryClient();
  const [resolutionType, setResolutionType] =
    useState<DiscrepancyResolutionType>("picking_error");
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [dispatchImmediately, setDispatchImmediately] = useState(false);

  useEffect(() => {
    if (target) {
      setResolutionType("picking_error");
      setResolutionNotes("");
      setDispatchImmediately(false);
    }
  }, [target]);

  const mutation = useMutation({
    mutationFn: () => {
      if (!target) {
        throw new Error("Discrepancy target is required.");
      }
      return resolveDeliveryDiscrepancy(target.dcId, {
        resolutionType,
        resolutionNotes: resolutionNotes.trim(),
        ...(target.rowVersion !== undefined
          ? { rowVersion: target.rowVersion }
          : {}),
        ...(resolutionType === "replacement_dc"
          ? { dispatchImmediately }
          : {}),
      });
    },
    onSuccess: (res) => {
      const repInfo = res.replacementDc
        ? ` · Dispatched replacement ${res.replacementDc.dcNumber}`
        : res.replacementMir
          ? ` · Created replacement ${res.replacementMir.mirNumber} (${res.replacementMir.status.replace(/_/g, " ")})`
          : "";
      toast.success(
        `Discrepancy resolved for ${res.challan.dcNumber}${repInfo}`,
      );
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({ queryKey: ["procurement"] });
      onOpenChange(false);
      onResolved?.();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Failed to resolve discrepancy"));
    },
  });

  return (
    <Dialog open={Boolean(target)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg p-0 overflow-hidden gap-0">
        <DialogHeader className="border-b bg-rose-500/5 px-6 py-4">
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="size-4 text-destructive" />
            Resolve Discrepancy —{" "}
            <span className="font-mono">{target?.dcNumber}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            Choose how quarantined variance from this Delivery Challan should be
            settled in warehouse stock and BOQ balances.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-6 py-5">
          <div className="space-y-2">
            <Label className="text-xs font-semibold">Resolution Mode *</Label>
            <div className="space-y-2">
              {RESOLUTION_OPTIONS.map((option) => {
                const selected = resolutionType === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setResolutionType(option.value)}
                    className={cn(
                      "w-full rounded-md border px-3 py-2.5 text-left transition-colors",
                      selected
                        ? "border-primary bg-primary/8 ring-1 ring-primary/30"
                        : "border-border bg-card hover:bg-muted/40",
                    )}
                  >
                    <p className="text-xs font-semibold text-foreground">
                      {option.label}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {option.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {resolutionType === "replacement_dc" && (
            <label
              htmlFor="dispatch-replacement-immediately"
              className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-muted/25 px-3 py-2.5 text-xs"
            >
              <Checkbox
                id="dispatch-replacement-immediately"
                checked={dispatchImmediately}
                onCheckedChange={(checked) =>
                  setDispatchImmediately(Boolean(checked))
                }
                className="mt-0.5"
              />
              <span>
                <strong className="font-medium text-foreground">
                  Dispatch replacement DC now if in stock
                </strong>
                <span className="mt-0.5 block text-muted-foreground">
                  If MAIN stock covers every replacement line, immediately creates
                  and dispatches the replacement DC; otherwise falls back cleanly to{" "}
                  <code>ready_for_dispatch</code> or <code>awaiting_stock</code>.
                </span>
              </span>
            </label>
          )}

          <div className="space-y-1.5">
            <Label
              htmlFor="unified-discrepancy-notes"
              className="text-xs font-semibold"
            >
              Resolution Notes * (min 3 chars)
            </Label>
            <Textarea
              id="unified-discrepancy-notes"
              rows={3}
              className="text-sm"
              placeholder="Document inspection finding, loading miss, or replacement reason..."
              value={resolutionNotes}
              onChange={(e) => setResolutionNotes(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter className="border-t bg-muted/20 px-6 py-3">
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
            disabled={
              resolutionNotes.trim().length < 3 || mutation.isPending
            }
            onClick={() => mutation.mutate()}
          >
            {mutation.isPending && (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            )}
            Confirm Resolution
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
