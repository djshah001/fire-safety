import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Plus,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import { getApiErrorMessage } from "@/api/client";
import {
  approveMir,
  consumableCatalogQuery,
  createMir,
  mirQuery,
  warehousesQuery,
  type ConsumableCatalogItem,
  type MaterialIssueRequest,
  type MirStatus,
} from "@/api/inventory";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from "../projectBadgeStyles";

const MIR_STATUS_META: Record<
  MirStatus,
  { label: string; tone: SemanticTone }
> = {
  pending_approval: { label: "Pending Approval", tone: "attention" },
  open: { label: "Open", tone: "progress" },
  ready_for_dispatch: { label: "Ready for Dispatch", tone: "progress" },
  awaiting_stock: { label: "Awaiting Stock (Purchase)", tone: "attention" },
  partially_dispatched: { label: "Partially Dispatched", tone: "progress" },
  partially_dispatched_awaiting_stock: {
    label: "Partial · Awaiting Stock",
    tone: "attention",
  },
  dispatched: { label: "Dispatched (DC Issued)", tone: "progress" },
  fulfilled_direct: { label: "Fulfilled Direct", tone: "success" },
  completed: { label: "Completed", tone: "success" },
  short_closed: { label: "Short Closed", tone: "neutral" },
  cancelled: { label: "Rejected / Cancelled", tone: "danger" },
};

function formatQty(val: string | number): string {
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  return n.toLocaleString("en-IN", { maximumFractionDigits: 4 });
}

type DraftConsumableLine = {
  item: ConsumableCatalogItem;
  requestedQty: string;
};

export function ProjectConsumablesTab({
  projectId,
  projectNumber,
  enabled,
  canRequestMaterials,
  canApproveMir,
  isAdmin,
  currentUserId,
}: {
  projectId: string;
  projectNumber: string;
  enabled: boolean;
  canRequestMaterials: boolean;
  canApproveMir: boolean;
  isAdmin: boolean;
  currentUserId?: string;
}) {
  const queryClient = useQueryClient();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [reason, setReason] = useState("");
  const [nonConsumableExceptionReason, setNonConsumableExceptionReason] =
    useState("");
  const [notes, setNotes] = useState("");
  const [pickerItemId, setPickerItemId] = useState("");
  const [pickerQty, setPickerQty] = useState("1");
  const [draftLines, setDraftLines] = useState<DraftConsumableLine[]>([]);

  const [rejectTarget, setRejectTarget] =
    useState<MaterialIssueRequest | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const requestsQuery = useQuery({
    ...mirQuery({ projectId }),
    enabled: Boolean(projectId) && enabled,
  });

  const catalogQuery = useQuery(consumableCatalogQuery(sheetOpen));
  const warehouses = useQuery({
    ...warehousesQuery(false),
    enabled: sheetOpen,
  });

  useEffect(() => {
    if (sheetOpen && !warehouseId && warehouses.data?.length) {
      const central =
        warehouses.data.find((w) => w.warehouseType === "central_warehouse") ??
        warehouses.data[0];
      if (central) setWarehouseId(central.id);
    }
  }, [sheetOpen, warehouseId, warehouses.data]);

  const consumableMirs = useMemo(
    () =>
      (requestsQuery.data ?? []).filter(
        (m) => m.requestCategory === "site_consumable",
      ),
    [requestsQuery.data],
  );

  const catalogItems = useMemo(
    () => catalogQuery.data ?? [],
    [catalogQuery.data],
  );

  const hasNonConsumable = draftLines.some(
    (l) => l.item.itemType !== "consumable",
  );

  function resetForm() {
    setReason("");
    setNonConsumableExceptionReason("");
    setNotes("");
    setPickerItemId("");
    setPickerQty("1");
    setDraftLines([]);
  }

  function addDraftLine() {
    const chosen = catalogItems.find((i) => i.id === pickerItemId);
    const qtyNum = Number(pickerQty);
    if (!chosen || !Number.isFinite(qtyNum) || qtyNum <= 0) return;
    setDraftLines((prev) => {
      const idx = prev.findIndex((p) => p.item.id === chosen.id);
      if (idx >= 0) {
        return prev.map((p, i) =>
          i === idx
            ? {
                ...p,
                requestedQty: String(Number(p.requestedQty) + qtyNum),
              }
            : p,
        );
      }
      return [...prev, { item: chosen, requestedQty: String(qtyNum) }];
    });
    setPickerItemId("");
    setPickerQty("1");
  }

  const createConsumableMirMutation = useMutation({
    mutationFn: () =>
      createMir({
        requestCategory: "site_consumable",
        projectId,
        warehouseId,
        reason: reason.trim(),
        nonConsumableExceptionReason: hasNonConsumable
          ? nonConsumableExceptionReason.trim()
          : undefined,
        notes: notes.trim() || undefined,
        lines: draftLines.map((l) => ({
          itemId: l.item.id,
          unitId: l.item.unitId,
          requestedQty: Number(l.requestedQty).toFixed(4),
        })),
      }),
    onSuccess: (mir) => {
      toast.success(
        `Consumable MIR ${mir.mirNumber} submitted for peer/PM approval.`,
      );
      resetForm();
      setSheetOpen(false);
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, "Failed to submit consumable request."),
      );
    },
  });

  const approveDecisionMutation = useMutation({
    mutationFn: ({
      mirId,
      decision,
      reasonText,
    }: {
      mirId: string;
      decision: "approved" | "rejected";
      reasonText?: string;
    }) =>
      approveMir(mirId, {
        decision,
        reason: reasonText?.trim() || undefined,
      }),
    onSuccess: (updated, vars) => {
      toast.success(
        vars.decision === "approved"
          ? `MIR ${updated.mirNumber} approved (${updated.status.replace(/_/g, " ")}).`
          : `MIR ${updated.mirNumber} rejected.`,
      );
      setRejectTarget(null);
      setRejectReason("");
      queryClient.invalidateQueries({ queryKey: ["inventory"] });
      queryClient.invalidateQueries({ queryKey: ["projects", projectId] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, "Failed to update MIR approval."));
    },
  });

  const pendingApprovalCount = consumableMirs.filter(
    (m) => m.status === "pending_approval",
  ).length;
  const awaitingPurchaseCount = consumableMirs.filter(
    (m) =>
      m.status === "awaiting_stock" ||
      m.status === "partially_dispatched_awaiting_stock",
  ).length;

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-lg border border-border bg-card shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3.5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Wrench className="size-4 text-primary" />
              <h2 className="text-sm font-semibold text-foreground">
                Consumables &amp; Non-BOQ Site Requests
              </h2>
              {pendingApprovalCount > 0 && (
                <Badge
                  variant="outline"
                  className={cn(
                    "h-5 px-2 text-[11px] font-medium",
                    SEMANTIC_BADGE_CLASSES.attention,
                  )}
                >
                  {pendingApprovalCount} pending approval
                </Badge>
              )}
              {awaitingPurchaseCount > 0 && (
                <Badge
                  variant="outline"
                  className={cn(
                    "h-5 px-2 text-[11px] font-medium",
                    SEMANTIC_BADGE_CLASSES.progress,
                  )}
                >
                  {awaitingPurchaseCount} awaiting purchase stock
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Request site consumables or exception non-BOQ items for{" "}
              <span className="font-mono font-medium text-foreground">
                {projectNumber}
              </span>
              . Approved out-of-stock requests route directly to the Purchase shortage queue.
            </p>
          </div>

          {canRequestMaterials && (
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => {
                resetForm();
                setSheetOpen(true);
              }}
            >
              <Plus className="size-3.5" />
              Request Consumables / Extra Material
            </Button>
          )}
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="sticky top-0 z-10 border-b border-border bg-muted/60">
              <TableRow className="hover:bg-transparent">
                <TableHead className="px-3 py-2 text-xs">MIR #</TableHead>
                <TableHead className="min-w-[240px] px-3 py-2 text-xs">
                  Items &amp; Qty
                </TableHead>
                <TableHead className="min-w-[200px] px-3 py-2 text-xs">
                  Reason
                </TableHead>
                <TableHead className="px-3 py-2 text-xs">Requested By</TableHead>
                <TableHead className="px-3 py-2 text-xs">Date</TableHead>
                <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                <TableHead className="px-3 py-2 text-right text-xs">
                  Action
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {requestsQuery.isPending ? (
                Array.from({ length: 3 }, (_, idx) => (
                  <TableRow key={idx}>
                    <TableCell colSpan={7} className="px-3 py-2.5">
                      <Skeleton className="h-6 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : consumableMirs.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="px-3 py-10 text-center text-xs text-muted-foreground"
                  >
                    <ClipboardList className="mx-auto mb-2 size-6 text-muted-foreground/40" />
                    No consumables or non-BOQ requests recorded for this project yet.
                  </TableCell>
                </TableRow>
              ) : (
                consumableMirs.map((mir) => {
                  const meta = MIR_STATUS_META[mir.status] ?? {
                    label: mir.status.replace(/_/g, " "),
                    tone: "neutral" as SemanticTone,
                  };
                  const isSelfSubmitted =
                    !isAdmin &&
                    Boolean(currentUserId) &&
                    mir.requestedByUserId === currentUserId;
                  const canActOnRow =
                    mir.status === "pending_approval" &&
                    canApproveMir &&
                    !isSelfSubmitted;

                  return (
                    <TableRow
                      key={mir.id}
                      className="transition-colors duration-150 hover:bg-muted/40"
                    >
                      <TableCell className="px-3 py-2.5 align-top font-mono text-xs font-semibold text-foreground">
                        <div>{mir.mirNumber}</div>
                        <div className="text-[11px] font-normal text-muted-foreground">
                          {mir.warehouseName}
                        </div>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 align-top text-xs">
                        <div className="space-y-1">
                          {mir.lines.map((line) => (
                            <div
                              key={line.id}
                              className="flex flex-wrap items-center gap-1.5"
                            >
                              <span className="font-mono font-medium">
                                {line.itemCode}
                              </span>
                              <span>· {line.itemName}</span>
                              <Badge
                                variant="secondary"
                                className="h-4 px-1.5 font-mono text-[10px] tabular-nums"
                              >
                                {formatQty(line.requestedQty)} {line.unitSymbol}
                              </Badge>
                              {line.itemType && line.itemType !== "consumable" && (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "h-4 px-1 text-[9px]",
                                    SEMANTIC_BADGE_CLASSES.attention,
                                  )}
                                >
                                  Non-Consumable
                                </Badge>
                              )}
                            </div>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 align-top text-xs">
                        <p className="text-foreground">{mir.reason || "—"}</p>
                        {mir.nonConsumableExceptionReason && (
                          <p className="mt-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                            Exception: {mir.nonConsumableExceptionReason}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="px-3 py-2.5 align-top text-xs text-muted-foreground">
                        <div>{mir.requestedByUserName}</div>
                        {mir.approvedByUserName && (
                          <div className="text-[11px]">
                            Reviewed: {mir.approvedByUserName}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="px-3 py-2.5 align-top font-mono text-xs text-muted-foreground tabular-nums">
                        {new Date(mir.createdAt).toLocaleDateString("en-IN")}
                      </TableCell>
                      <TableCell className="px-3 py-2.5 align-top">
                        <Badge
                          variant="outline"
                          className={cn(
                            "px-2 py-0.5 text-xs font-medium whitespace-nowrap",
                            SEMANTIC_BADGE_CLASSES[meta.tone],
                          )}
                        >
                          {meta.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 text-right align-top">
                        {mir.status === "pending_approval" && canApproveMir ? (
                          isSelfSubmitted ? (
                            <span className="text-[11px] text-muted-foreground">
                              Peer approval required
                            </span>
                          ) : (
                            <div className="flex justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                className="h-7 gap-1 px-2 text-xs"
                                disabled={
                                  !canActOnRow || approveDecisionMutation.isPending
                                }
                                onClick={() =>
                                  approveDecisionMutation.mutate({
                                    mirId: mir.id,
                                    decision: "approved",
                                  })
                                }
                              >
                                <CheckCircle2 className="size-3" />
                                Approve
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                                disabled={approveDecisionMutation.isPending}
                                onClick={() => {
                                  setRejectTarget(mir);
                                  setRejectReason("");
                                }}
                              >
                                <XCircle className="size-3" />
                                Reject
                              </Button>
                            </div>
                          )
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </section>

      {/* Sheet: Request Consumables / Extra Material (Project-locked, zero rupees) */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2 text-base">
              <Wrench className="size-4 text-primary" />
              Request Consumables / Extra Material
            </SheetTitle>
            <SheetDescription>
              Locked to Project <span className="font-mono">{projectNumber}</span>.
              Approved requests issue from Store or route to Purchase if out of stock.
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Source Warehouse *</Label>
              <SearchableSelect
                value={warehouseId}
                onValueChange={setWarehouseId}
                placeholder="Select central or site warehouse..."
                searchPlaceholder="Search warehouses..."
                options={(warehouses.data ?? []).map((w) => ({
                  value: w.id,
                  label: `${w.code} — ${w.name}`,
                }))}
                triggerClassName="h-9 text-xs"
              />
            </div>

            <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
              <Label className="text-xs font-semibold">
                Add Consumable / Material Line *
              </Label>
              <div className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-12 sm:col-span-7">
                  <SearchableSelect
                    value={pickerItemId}
                    onValueChange={setPickerItemId}
                    placeholder="Select consumable or standard item..."
                    searchPlaceholder="Search by item code or name..."
                    emptyText={
                      catalogQuery.isPending
                        ? "Loading catalogue..."
                        : "No matching items."
                    }
                    options={catalogItems.map((it) => ({
                      value: it.id,
                      label: `${it.code} — ${it.name}`,
                      meta:
                        it.itemType === "consumable"
                          ? `Consumable · ${it.unitSymbol}`
                          : `Non-Consumable · ${it.unitSymbol}`,
                    }))}
                    triggerClassName="h-8 text-xs"
                  />
                </div>
                <div className="col-span-7 sm:col-span-3">
                  <Input
                    type="number"
                    min="0.0001"
                    step="0.01"
                    placeholder="Qty"
                    value={pickerQty}
                    onChange={(e) => setPickerQty(e.target.value)}
                    className="h-8 font-mono text-xs tabular-nums"
                  />
                </div>
                <div className="col-span-5 sm:col-span-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-8 w-full text-xs"
                    disabled={
                      !pickerItemId ||
                      !Number.isFinite(Number(pickerQty)) ||
                      Number(pickerQty) <= 0
                    }
                    onClick={addDraftLine}
                  >
                    Add
                  </Button>
                </div>
              </div>

              {draftLines.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {draftLines.map((line) => (
                    <div
                      key={line.item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold">
                          {line.item.code}
                        </span>
                        <span>{line.item.name}</span>
                        {line.item.itemType !== "consumable" && (
                          <Badge
                            variant="outline"
                            className={cn(
                              "h-4 px-1 text-[10px]",
                              SEMANTIC_BADGE_CLASSES.attention,
                            )}
                          >
                            Non-Consumable Exception
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          min="0.0001"
                          step="0.01"
                          value={line.requestedQty}
                          onChange={(e) =>
                            setDraftLines((prev) =>
                              prev.map((p) =>
                                p.item.id === line.item.id
                                  ? { ...p, requestedQty: e.target.value }
                                  : p,
                              ),
                            )
                          }
                          className="h-7 w-20 text-right font-mono text-xs"
                        />
                        <span className="font-mono text-xs text-muted-foreground">
                          {line.item.unitSymbol}
                        </span>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="size-6 text-destructive"
                          onClick={() =>
                            setDraftLines((prev) =>
                              prev.filter((p) => p.item.id !== line.item.id),
                            )
                          }
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cons-mir-reason" className="text-xs font-semibold">
                Site Reason / Work Area * (min 5 chars)
              </Label>
              <Textarea
                id="cons-mir-reason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Joint sealing and bracket anchoring in Basement 1 riser..."
                className="text-sm"
              />
            </div>

            {hasNonConsumable && (
              <Alert className="border-amber-500/40 bg-amber-500/10">
                <AlertTriangle className="size-4 text-amber-600" />
                <AlertDescription className="space-y-2 text-xs">
                  <p className="font-medium text-foreground">
                    Standard (non-consumable) item selected — justification required
                  </p>
                  <Textarea
                    rows={2}
                    value={nonConsumableExceptionReason}
                    onChange={(e) =>
                      setNonConsumableExceptionReason(e.target.value)
                    }
                    placeholder="Explain urgent non-BOQ / exception need (min 5 chars)..."
                    className="bg-background text-xs"
                  />
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="cons-mir-notes" className="text-xs font-semibold">
                Additional Notes (Optional)
              </Label>
              <Input
                id="cons-mir-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Delivery contact or urgent timing note..."
                className="h-9 text-xs"
              />
            </div>
          </SheetBody>

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSheetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="gap-1.5"
              disabled={
                createConsumableMirMutation.isPending ||
                !warehouseId ||
                draftLines.length === 0 ||
                draftLines.some((l) => !(Number(l.requestedQty) > 0)) ||
                reason.trim().length < 5 ||
                (hasNonConsumable &&
                  nonConsumableExceptionReason.trim().length < 5)
              }
              onClick={() => createConsumableMirMutation.mutate()}
            >
              {createConsumableMirMutation.isPending && (
                <Loader2 className="size-3.5 animate-spin" />
              )}
              Submit Request
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Dialog: Reject Pending Consumable MIR */}
      <Dialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => !open && setRejectTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Reject Consumable MIR
            </DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {rejectTarget?.mirNumber}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="mir-reject-reason" className="text-xs font-semibold">
              Rejection Reason (Optional)
            </Label>
            <Textarea
              id="mir-reject-reason"
              rows={2}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Explain why this consumable request is declined..."
              className="text-sm"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRejectTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={approveDecisionMutation.isPending}
              onClick={() =>
                rejectTarget &&
                approveDecisionMutation.mutate({
                  mirId: rejectTarget.id,
                  decision: "rejected",
                  reasonText: rejectReason,
                })
              }
            >
              {approveDecisionMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Confirm Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
