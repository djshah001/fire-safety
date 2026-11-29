import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, GitMerge, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { getApiErrorMessage } from "@/api/client";
import {
  customersQuery,
  mergeCustomers,
  previewCustomerMerge,
  type CustomerMergePreview,
} from "@/api/crm";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export function CustomerMergeDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [sourceCustomerId, setSourceCustomerId] = useState("");
  const [targetCustomerId, setTargetCustomerId] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<CustomerMergePreview | null>(null);

  const customers = useQuery({
    ...customersQuery({ status: "active", page: 1, pageSize: 100 }),
    enabled: open,
  });

  const previewMutation = useMutation({
    mutationFn: () => previewCustomerMerge({ sourceCustomerId, targetCustomerId }),
    onSuccess: (data) => setPreview(data),
    onError: (err) => {
      setPreview(null);
      toast.error(getApiErrorMessage(err));
    },
  });

  const mergeMutation = useMutation({
    mutationFn: () => {
      if (!preview) throw new Error("Run merge preview first.");
      return mergeCustomers({
        sourceCustomerId: preview.source.id,
        targetCustomerId: preview.target.id,
        expectedTargetVersion: preview.target.rowVersion,
        reason: reason.trim(),
      });
    },
    onSuccess: () => {
      toast.success("Duplicate customer merged cleanly into surviving record.");
      void queryClient.invalidateQueries({ queryKey: ["crm"] });
      setPreview(null);
      setSourceCustomerId("");
      setTargetCustomerId("");
      setReason("");
      onOpenChange(false);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const options = customers.data?.items ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitMerge className="size-4 text-primary" />
            Merge Duplicate Customer
          </DialogTitle>
          <DialogDescription>
            Re-link all leads, opportunities, sites, contacts, projects, invoices, receipts, and AMC contracts from a duplicate customer into the surviving record.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto space-y-4 py-1 pr-1">
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Duplicate Source Customer (Will Be Deactivated)</Label>
            <Select
              value={sourceCustomerId}
              onValueChange={(v) => {
                setSourceCustomerId(v);
                setPreview(null);
              }}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Select duplicate customer…" />
              </SelectTrigger>
              <SelectContent>
                {options.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.displayName}{c.gstin ? ` (${c.gstin})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Surviving Target Customer</Label>
            <Select
              value={targetCustomerId}
              onValueChange={(v) => {
                setTargetCustomerId(v);
                setPreview(null);
              }}
            >
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Select surviving customer…" />
              </SelectTrigger>
              <SelectContent>
                {options
                  .filter((c) => c.id !== sourceCustomerId)
                  .map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.displayName}{c.gstin ? ` (${c.gstin})` : ""}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={
              !sourceCustomerId ||
              !targetCustomerId ||
              sourceCustomerId === targetCustomerId ||
              previewMutation.isPending
            }
            onClick={() => previewMutation.mutate()}
          >
            {previewMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
            Preview Records to Transfer
          </Button>

          {preview && (
            <Alert>
              <AlertTriangle className="size-4 text-amber-600" />
              <AlertTitle className="text-xs font-semibold">
                Transferring &ldquo;{preview.source.displayName}&rdquo; &rarr; &ldquo;{preview.target.displayName}&rdquo;
              </AlertTitle>
              <AlertDescription className="mt-2 flex flex-wrap gap-1.5">
                {Object.entries(preview.countsToTransfer).map(([k, v]) => (
                  <Badge key={k} variant={v > 0 ? "default" : "secondary"} className="text-[10px]">
                    {k}: {v}
                  </Badge>
                ))}
              </AlertDescription>
            </Alert>
          )}

          {preview && (
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Audit Merge Reason</Label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                placeholder="Explain why these customer records are duplicates…"
              />
            </div>
          )}
        </div>

        <DialogFooter className="border-t pt-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!preview || reason.trim().length < 3 || mergeMutation.isPending}
            onClick={() => mergeMutation.mutate()}
          >
            {mergeMutation.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
            Confirm Merge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
