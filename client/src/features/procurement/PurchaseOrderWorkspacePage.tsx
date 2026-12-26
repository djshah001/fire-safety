import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck2,
  FileEdit,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  Mail,
  MessageSquare,
  MoreHorizontal,
  PackageCheck,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Truck,
  Warehouse,
  XCircle,
} from "lucide-react";

import { getApiErrorMessage } from "@/api/client";
import {
  backfillPoDirectDcFromGrn,
  cancelPoDirectDc,
  createPoDirectDc,
  deliveryChallanPdfUrl,
  deliveryChallanPodPhotoUrl,
} from "@/api/inventory";
import {
  amendPurchaseOrder,
  approvePoRevision,
  cancelPurchaseOrder,
  createSupplierReturn,
  dispatchPurchaseOrderToVendor,
  dispatchSupplierReturn,
  inspectGoodsReceipt,
  issuePurchaseOrder,
  poPdfUrl,
  purchaseOrderWorkspaceQuery,
  recordSupplierReturnReplacement,
  settleSupplierReturnCredit,
  shortClosePurchaseOrder,
  submitPoRevision,
  supplierReturnPdfUrl,
  type DirectDeliveryChallanSummary,
  type GoodsReceipt,
  type SupplierReturn,
} from "@/api/purchaseOrders";
import { StatusBadge } from "@/components/data-table/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { TRANSITION_FAST } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { GoodsReceiptSheet } from "./GoodsReceiptSheet";

function formatInr(val: string) {
  const n = Number(val);
  return Number.isNaN(n)
    ? val
    : n.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
}

const PO_STAGE_STEPS = [
  { key: "draft", label: "Draft" },
  { key: "pending_approval", label: "Approval" },
  { key: "approved", label: "Approved" },
  { key: "issued", label: "Issued" },
  { key: "delivered", label: "Delivered" },
] as const;

function getPoStepIndex(status: string): number {
  switch (status) {
    case "draft":
      return 0;
    case "pending_approval":
      return 1;
    case "approved":
      return 2;
    case "issued":
    case "partially_delivered":
      return 3;
    case "delivered":
    case "closed":
      return 4;
    default:
      return -1;
  }
}

function PoStageStepper({ status }: { status: string }) {
  const isTerminal = status === "cancelled" || status === "short_closed";
  const currentIndex = getPoStepIndex(status);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3">
      {PO_STAGE_STEPS.map((step, index) => {
        const isDone = !isTerminal && currentIndex > index;
        const isActive = !isTerminal && currentIndex === index;

        return (
          <div key={step.key} className="flex items-center gap-2">
            <div
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors duration-200",
                isDone &&
                  "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                isActive && "border-primary/40 bg-primary/10 text-primary",
                !isDone &&
                  !isActive &&
                  "border-border bg-muted/40 text-muted-foreground",
              )}
            >
              <span className="font-mono text-[11px] tabular-nums">
                {index + 1}
              </span>
              <span>{step.label}</span>
            </div>
            {index < PO_STAGE_STEPS.length - 1 && (
              <div
                className={cn(
                  "h-px w-4 transition-colors duration-200 sm:w-8",
                  isDone ? "bg-emerald-500/40" : "bg-border",
                )}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function ExpandableSpec({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 90;

  return (
    <div className="mt-0.5 min-w-0">
      <p
        className={cn(
          "break-words whitespace-normal text-[11px] leading-relaxed text-muted-foreground",
          !expanded && isLong && "line-clamp-2",
        )}
      >
        {text}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-medium text-primary hover:underline"
        >
          {expanded ? (
            <>
              Show less <ChevronUp className="size-3" />
            </>
          ) : (
            <>
              Show more <ChevronDown className="size-3" />
            </>
          )}
        </button>
      )}
    </div>
  );
}

export function PurchaseOrderWorkspacePage() {
  const { poId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const workspace = useQuery(purchaseOrderWorkspaceQuery(poId));

  const currentTab = searchParams.get("tab") || "items";

  const [receiptSheetOpen, setReceiptSheetOpen] = useState(false);
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState("");
  const [amendDialogOpen, setAmendDialogOpen] = useState(false);
  const [amendReason, setAmendReason] = useState("");
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [inspectModalGrn, setInspectModalGrn] = useState<GoodsReceipt | null>(
    null,
  );
  const [inspectionQtys, setInspectionQtys] = useState<
    Record<string, { accepted: string; rejected: string; reason: string }>
  >({});

  const [shortCloseOpen, setShortCloseOpen] = useState(false);
  const [shortCloseReason, setShortCloseReason] = useState("");

  const [dispatchSheetOpen, setDispatchSheetOpen] = useState(false);
  const [dispatchChannel, setDispatchChannel] = useState<
    "email" | "whatsapp_msg91" | "whatsapp_manual"
  >("email");
  const [dispatchRecipientName, setDispatchRecipientName] = useState("");
  const [dispatchRecipientContact, setDispatchRecipientContact] = useState("");
  const [dispatchCustomMessage, setDispatchCustomMessage] = useState("");

  const [rtvCreateGrn, setRtvCreateGrn] = useState<GoodsReceipt | null>(null);
  const [rtvResolutionType, setRtvResolutionType] = useState<
    "replacement" | "credit_note" | "deduction"
  >("replacement");
  const [rtvReason, setRtvReason] = useState("");
  const [rtvLineQtys, setRtvLineQtys] = useState<
    Record<string, { qty: string; remarks: string }>
  >({});

  const [rtvDispatchTarget, setRtvDispatchTarget] =
    useState<SupplierReturn | null>(null);
  const [rtvCarrier, setRtvCarrier] = useState("");
  const [rtvVehicle, setRtvVehicle] = useState("");
  const [rtvDispatchDate, setRtvDispatchDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  const [rtvReplacementTarget, setRtvReplacementTarget] =
    useState<SupplierReturn | null>(null);
  const [rtvReplacementQtys, setRtvReplacementQtys] = useState<
    Record<string, string>
  >({});

  const [rtvCreditTarget, setRtvCreditTarget] = useState<SupplierReturn | null>(
    null,
  );
  const [rtvCreditRef, setRtvCreditRef] = useState("");
  const [directDcSheetOpen, setDirectDcSheetOpen] = useState(false);
  const [directDcDispatchDate, setDirectDcDispatchDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [directDcVendorChallan, setDirectDcVendorChallan] = useState("");
  const [directDcTransporter, setDirectDcTransporter] = useState("");
  const [directDcVehicle, setDirectDcVehicle] = useState("");
  const [directDcReceiver, setDirectDcReceiver] = useState("");
  const [directDcNotes, setDirectDcNotes] = useState("");
  const [directDcQtys, setDirectDcQtys] = useState<Record<string, string>>({});
  const [cancelDirectDcTarget, setCancelDirectDcTarget] =
    useState<DirectDeliveryChallanSummary | null>(null);
  const [cancelDirectDcReason, setCancelDirectDcReason] = useState("");

  const handleTabChange = (value: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", value);
        return next;
      },
      { replace: true },
    );
  };

  const invalidate = () => {
    queryClient.invalidateQueries({
      queryKey: ["procurement", "purchase-orders", poId],
    });
    queryClient.invalidateQueries({
      queryKey: ["procurement", "purchase-orders"],
    });
    queryClient.invalidateQueries({ queryKey: ["inventory"] });
    queryClient.invalidateQueries({ queryKey: ["projects"] });
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (!poId || !workspace.data) throw new Error("Workspace not ready");
      return submitPoRevision(poId, workspace.data.currentRevision.rowVersion);
    },
    onSuccess: () => {
      toast.success("Purchase Order revision submitted for approval.");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const approveMutation = useMutation({
    mutationFn: async () => {
      if (!poId || !workspace.data) throw new Error("Workspace not ready");
      return approvePoRevision(
        poId,
        workspace.data.currentRevision.rowVersion,
        approvalNotes.trim() || undefined,
      );
    },
    onSuccess: () => {
      toast.success("Purchase Order revision approved!");
      setApproveDialogOpen(false);
      setApprovalNotes("");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const issueMutation = useMutation({
    mutationFn: async () => {
      if (!poId || !workspace.data) throw new Error("Workspace not ready");
      return issuePurchaseOrder(
        poId,
        workspace.data.currentRevision.rowVersion,
      );
    },
    onSuccess: () => {
      toast.success(
        "Purchase Order issued with immutable PDF snapshot generated.",
      );
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const amendMutation = useMutation({
    mutationFn: async () => {
      if (!poId || !workspace.data) throw new Error("Workspace not ready");
      if (!amendReason.trim() || amendReason.trim().length < 5) {
        throw new Error(
          "Please enter a clear amendment reason of at least 5 characters.",
        );
      }
      return amendPurchaseOrder(
        poId,
        workspace.data.purchaseOrder.rowVersion,
        amendReason.trim(),
      );
    },
    onSuccess: (data) => {
      toast.success(
        `Amendment revision R${data?.revisionNumber ?? ""} created.`,
      );
      setAmendDialogOpen(false);
      setAmendReason("");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: async () => {
      if (!poId || !workspace.data) throw new Error("Workspace not ready");
      if (!cancelReason.trim() || cancelReason.trim().length < 5) {
        throw new Error(
          "Please enter a cancellation reason of at least 5 characters.",
        );
      }
      return cancelPurchaseOrder(
        poId,
        workspace.data.purchaseOrder.rowVersion,
        cancelReason.trim(),
      );
    },
    onSuccess: () => {
      toast.success("Purchase Order cancelled.");
      setCancelDialogOpen(false);
      setCancelReason("");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const inspectMutation = useMutation({
    mutationFn: async () => {
      if (!inspectModalGrn) throw new Error("Goods receipt not selected");
      const lines = inspectModalGrn.lines.map((l) => {
        const itemState = inspectionQtys[l.id] ?? {
          accepted: l.deliveredQuantity,
          rejected: "0",
          reason: "",
        };
        return {
          goodsReceiptLineId: l.id,
          acceptedQuantity: itemState.accepted,
          rejectedQuantity: itemState.rejected,
          rejectionReason: itemState.reason.trim() || undefined,
        };
      });
      return inspectGoodsReceipt(
        inspectModalGrn.id,
        inspectModalGrn.rowVersion,
        lines,
      );
    },
    onSuccess: () => {
      toast.success("Goods receipt inspection saved.");
      setInspectModalGrn(null);
      setInspectionQtys({});
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const shortCloseMutation = useMutation({
    mutationFn: async () => {
      if (!poId || !workspace.data) throw new Error("Workspace not ready");
      return shortClosePurchaseOrder(
        poId,
        workspace.data.purchaseOrder.rowVersion,
        shortCloseReason.trim(),
      );
    },
    onSuccess: () => {
      toast.success("Purchase Order short-closed.");
      setShortCloseOpen(false);
      setShortCloseReason("");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const dispatchVendorMutation = useMutation({
    mutationFn: async () => {
      if (!poId) throw new Error("PO missing");
      return dispatchPurchaseOrderToVendor(poId, {
        channel: dispatchChannel,
        recipientName: dispatchRecipientName.trim(),
        recipientContact: dispatchRecipientContact.trim(),
        customMessage: dispatchCustomMessage.trim() || undefined,
      });
    },
    onSuccess: (res) => {
      if (res.manualWhatsAppUrl) {
        window.open(res.manualWhatsAppUrl, "_blank", "noopener,noreferrer");
      }
      toast.success(
        res.fallbackToManual
          ? "MSG91 unavailable — opened WhatsApp Web fallback and logged dispatch."
          : res.dispatch.status === "manual_opened"
            ? "Opened WhatsApp Web and logged vendor dispatch."
            : "Purchase Order sent to vendor.",
      );
      setDispatchSheetOpen(false);
      setDispatchCustomMessage("");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const createRtvMutation = useMutation({
    mutationFn: async () => {
      if (!poId || !rtvCreateGrn) throw new Error("GRN not selected");
      const rtvLines = rtvCreateGrn.lines
        .map((l) => {
          const entry = rtvLineQtys[l.id];
          const qty = Number(entry?.qty ?? 0);
          if (qty <= 0) return null;
          return {
            goodsReceiptLineId: l.id,
            returnQuantity: qty.toFixed(4),
            remarks: entry?.remarks.trim() || undefined,
          };
        })
        .filter(
          (
            x,
          ): x is {
            goodsReceiptLineId: string;
            returnQuantity: string;
            remarks: string | undefined;
          } => Boolean(x),
        );
      if (rtvLines.length === 0) {
        throw new Error("Enter at least one positive return quantity.");
      }
      return createSupplierReturn({
        purchaseOrderId: poId,
        goodsReceiptId: rtvCreateGrn.id,
        resolutionType: rtvResolutionType,
        reason: rtvReason.trim(),
        lines: rtvLines,
      });
    },
    onSuccess: (rtv) => {
      toast.success(`Supplier Return ${rtv.rtvNumber} drafted.`);
      setRtvCreateGrn(null);
      setRtvReason("");
      setRtvLineQtys({});
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const dispatchRtvMutation = useMutation({
    mutationFn: async () => {
      if (!rtvDispatchTarget) throw new Error("RTV not selected");
      return dispatchSupplierReturn(rtvDispatchTarget.id, {
        expectedVersion: rtvDispatchTarget.rowVersion,
        transporterName: rtvCarrier.trim() || undefined,
        vehicleNumber: rtvVehicle.trim() || undefined,
        dispatchDate: rtvDispatchDate,
      });
    },
    onSuccess: (rtv) => {
      toast.success(`RTV ${rtv.rtvNumber} dispatched & Challan PDF ready.`);
      setRtvDispatchTarget(null);
      setRtvCarrier("");
      setRtvVehicle("");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const replacementRtvMutation = useMutation({
    mutationFn: async () => {
      if (!rtvReplacementTarget) throw new Error("RTV not selected");
      const repLines = rtvReplacementTarget.lines
        .map((l) => {
          const qty = Number(rtvReplacementQtys[l.id] ?? 0);
          if (qty <= 0) return null;
          return {
            supplierReturnLineId: l.id,
            receivedQuantity: qty.toFixed(4),
          };
        })
        .filter(
          (
            x,
          ): x is { supplierReturnLineId: string; receivedQuantity: string } =>
            Boolean(x),
        );
      if (repLines.length === 0) {
        throw new Error("Enter at least one replacement quantity received.");
      }
      return recordSupplierReturnReplacement(rtvReplacementTarget.id, {
        expectedVersion: rtvReplacementTarget.rowVersion,
        lines: repLines,
      });
    },
    onSuccess: () => {
      toast.success("Vendor replacement receipt recorded.");
      setRtvReplacementTarget(null);
      setRtvReplacementQtys({});
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const settleCreditRtvMutation = useMutation({
    mutationFn: async () => {
      if (!rtvCreditTarget) throw new Error("RTV not selected");
      return settleSupplierReturnCredit(rtvCreditTarget.id, {
        expectedVersion: rtvCreditTarget.rowVersion,
        creditNoteReference: rtvCreditRef.trim(),
      });
    },
    onSuccess: () => {
      toast.success("Credit note / deduction settlement recorded.");
      setRtvCreditTarget(null);
      setRtvCreditRef("");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const createDirectDcMutation = useMutation({
    mutationFn: async () => {
      if (!poId) throw new Error("PO missing");
      const selectedLines = Object.entries(directDcQtys)
        .map(([purchaseOrderLineId, qty]) => ({
          purchaseOrderLineId,
          dispatchedQty: qty.trim(),
        }))
        .filter((l) => Number(l.dispatchedQty) > 0);
      if (selectedLines.length === 0) {
        throw new Error("Enter a positive dispatch quantity on at least one direct-to-site line.");
      }
      return createPoDirectDc({
        purchaseOrderId: poId,
        vendorChallanNumber: directDcVendorChallan.trim() || undefined,
        transporterName: directDcTransporter.trim() || undefined,
        vehicleNumber: directDcVehicle.trim().toUpperCase() || undefined,
        receiverName: directDcReceiver.trim() || undefined,
        notes: directDcNotes.trim() || undefined,
        lines: selectedLines,
      });
    },
    onSuccess: (challan) => {
      toast.success(`Company Site DC ${challan.dcNumber} generated.`, {
        action: {
          label: "Download A5 PDF",
          onClick: () =>
            window.open(
              deliveryChallanPdfUrl(challan.id),
              "_blank",
              "noopener,noreferrer",
            ),
        },
      });
      setDirectDcSheetOpen(false);
      setDirectDcVendorChallan("");
      setDirectDcTransporter("");
      setDirectDcVehicle("");
      setDirectDcReceiver("");
      setDirectDcNotes("");
      setDirectDcQtys({});
      handleTabChange("site-dcs");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const backfillDirectDcMutation = useMutation({
    mutationFn: async (grnId: string) => backfillPoDirectDcFromGrn(grnId, {}),
    onSuccess: (challan) => {
      toast.success(`Company DC ${challan.dcNumber} generated from GRN.`, {
        action: challan.hasPdf
          ? {
              label: "Open PDF",
              onClick: () =>
                window.open(
                  deliveryChallanPdfUrl(challan.id),
                  "_blank",
                  "noopener,noreferrer",
                ),
            }
          : undefined,
      });
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const cancelDirectDcMutation = useMutation({
    mutationFn: async () => {
      if (!cancelDirectDcTarget) throw new Error("DC not selected");
      return cancelPoDirectDc(cancelDirectDcTarget.id, {
        rowVersion: cancelDirectDcTarget.rowVersion,
        reason: cancelDirectDcReason.trim(),
      });
    },
    onSuccess: (challan) => {
      toast.success(`Direct Site DC ${challan.dcNumber} cancelled.`);
      setCancelDirectDcTarget(null);
      setCancelDirectDcReason("");
      invalidate();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (workspace.isPending) {
    return (
      <main className="mx-auto w-full max-w-[1800px] space-y-6 p-4 sm:p-6 lg:p-8">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-96 w-full" />
      </main>
    );
  }

  if (workspace.isError || !workspace.data) {
    return (
      <main className="mx-auto max-w-4xl p-6">
        <Button asChild variant="ghost" size="sm" className="h-8 text-xs">
          <Link to="/procurement/purchase-orders">
            <ArrowLeft className="mr-1.5 size-3.5" /> Back to Purchase Orders
          </Link>
        </Button>
        <Alert className="mt-6" variant="destructive">
          <AlertCircle className="size-4" />
          <AlertTitle>Purchase Order unavailable</AlertTitle>
          <AlertDescription className="text-xs">
            {getApiErrorMessage(
              workspace.error,
              "The requested PO is not available.",
            )}
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  const {
    purchaseOrder,
    currentRevision,
    revisions,
    lines,
    goodsReceipts,
    directDeliveryChallans = [],
    vendorContact,
    dispatches,
    supplierReturns,
    capabilities,
  } = workspace.data;

  const directSiteLines = lines.filter(
    (l) => l.destinationType === "direct_to_site",
  );

  const resolvedDeliveryMode: "direct_to_site" | "warehouse" | "mixed" =
    purchaseOrder.deliveryMode ??
    (lines.length > 0 && directSiteLines.length === lines.length
      ? "direct_to_site"
      : directSiteLines.length > 0
        ? "mixed"
        : "warehouse");

  const openGenerateDirectDcSheet = () => {
    const initial: Record<string, string> = {};
    for (const line of directSiteLines) {
      const rem = Number(line.remainingDirectDispatchableQty ?? 0);
      if (rem > 0) {
        initial[line.id] = line.remainingDirectDispatchableQty ?? "0";
      }
    }
    setDirectDcQtys(initial);
    setDirectDcVendorChallan("");
    setDirectDcTransporter("");
    setDirectDcVehicle("");
    setDirectDcReceiver("");
    setDirectDcNotes("");
    setDirectDcSheetOpen(true);
  };

  const hasOverflowActions =
    capabilities.canAmend ||
    capabilities.canShortClose ||
    capabilities.canCancel;

  const PO_TABS = [
    {
      value: "items",
      label: "Line Items",
      icon: PackageCheck,
      count: lines.length,
    },
    {
      value: "receipts",
      label: "GRNs",
      icon: Truck,
      count: goodsReceipts.length,
    },
    {
      value: "site-dcs",
      label: "Site DCs",
      icon: FileText,
      count: directDeliveryChallans.length,
    },
    {
      value: "dispatches",
      label: "Dispatches",
      icon: Send,
      count: dispatches.length,
    },
    {
      value: "returns",
      label: "Returns / RTV",
      icon: RotateCcw,
      count: supplierReturns.length,
    },
    {
      value: "history",
      label: "Revisions",
      icon: History,
      count: revisions.length,
    },
  ] as const;

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      {/* Header & Breadcrumb */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="-ml-2 h-8 px-2 text-xs"
            >
              <Link to="/procurement/purchase-orders">
                <ArrowLeft className="mr-1.5 size-3.5" /> Purchase Orders
              </Link>
            </Button>
            <span className="text-muted-foreground">/</span>
            <span className="font-mono text-xs font-semibold text-primary">
              {purchaseOrder.poNumber}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight">
              {purchaseOrder.title}
            </h1>
            <StatusBadge status={purchaseOrder.status} />
            <Badge variant="outline" className="font-mono text-xs">
              Rev R{currentRevision.revisionNumber}
            </Badge>
            {resolvedDeliveryMode === "direct_to_site" ? (
              <Badge
                variant="outline"
                className="gap-1 border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300"
              >
                <Truck className="size-3" />
                Direct to Site
              </Badge>
            ) : resolvedDeliveryMode === "mixed" ? (
              <Badge
                variant="outline"
                className="gap-1 border-blue-500/40 bg-blue-500/10 text-xs text-blue-700 dark:text-blue-300"
              >
                <Truck className="size-3" />
                Mixed (Site + Warehouse)
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="gap-1 border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300"
              >
                <Warehouse className="size-3" />
                Central Warehouse
              </Badge>
            )}
          </div>
        </div>

        {/* Action Controls (Primary CTA + Secondary + Overflow Menu) */}
        <div className="flex flex-wrap items-center gap-2">
          {currentRevision.issuedPdfStorageId && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
            >
              <a
                href={poPdfUrl(purchaseOrder.id)}
                target="_blank"
                rel="noreferrer"
              >
                <Download className="size-3.5" /> PDF
              </a>
            </Button>
          )}

          {capabilities.canDispatchVendor && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => {
                setDispatchRecipientName(
                  vendorContact?.name || purchaseOrder.vendorName,
                );
                const preferredChannel = vendorContact?.email
                  ? "email"
                  : "whatsapp_msg91";
                setDispatchChannel(preferredChannel);
                setDispatchRecipientContact(
                  preferredChannel === "email"
                    ? (vendorContact?.email ?? "")
                    : (vendorContact?.phone ?? ""),
                );
                setDispatchSheetOpen(true);
              }}
            >
              <Mail className="size-3.5" /> Send to Vendor
            </Button>
          )}

          {capabilities.canSubmit && (
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => submitMutation.mutate()}
              disabled={submitMutation.isPending}
            >
              {submitMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Send className="size-3.5" />
              )}
              {submitMutation.isPending ? "Submitting…" : "Submit for Approval"}
            </Button>
          )}

          {capabilities.canApprove && (
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setApproveDialogOpen(true)}
            >
              <CheckCircle2 className="size-3.5" /> Approve PO
            </Button>
          )}

          {capabilities.canIssue && (
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => issueMutation.mutate()}
              disabled={issueMutation.isPending}
            >
              {issueMutation.isPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <FileCheck2 className="size-3.5" />
              )}
              {issueMutation.isPending ? "Issuing PDF…" : "Issue PO"}
            </Button>
          )}

          {capabilities.canCreateDirectDc && (
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={openGenerateDirectDcSheet}
            >
              <FileText className="size-3.5" /> Generate Site DC
            </Button>
          )}

          {capabilities.canReceive && (
            <Button
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setReceiptSheetOpen(true)}
            >
              <Truck className="size-3.5" /> Record Delivery (GRN)
            </Button>
          )}

          {hasOverflowActions && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon-sm"
                  className="size-8"
                  aria-label="More PO actions"
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {capabilities.canAmend && (
                  <DropdownMenuItem onClick={() => setAmendDialogOpen(true)}>
                    <FileEdit className="mr-2 size-3.5" />
                    Amend PO
                  </DropdownMenuItem>
                )}
                {capabilities.canShortClose && (
                  <DropdownMenuItem onClick={() => setShortCloseOpen(true)}>
                    <Ban className="mr-2 size-3.5 text-amber-600" />
                    Short-Close PO
                  </DropdownMenuItem>
                )}
                {capabilities.canCancel && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => setCancelDialogOpen(true)}
                    >
                      <XCircle className="mr-2 size-3.5" />
                      Cancel PO
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {/* PO Stage Stepper */}
      <PoStageStepper status={purchaseOrder.status} />

      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card className="shadow-2xs">
          <CardHeader className="p-4 pb-2">
            <CardDescription className="text-xs">
              Vendor / Supplier
            </CardDescription>
            <CardTitle className="text-sm font-semibold">
              {purchaseOrder.vendorName}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 font-mono text-xs text-muted-foreground">
            Code: {purchaseOrder.vendorCode}
          </CardContent>
        </Card>

        <Card className="shadow-2xs">
          <CardHeader className="p-4 pb-2">
            <CardDescription className="text-xs">Project</CardDescription>
            <CardTitle className="text-sm font-semibold">
              {purchaseOrder.projectTitle}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 font-mono text-xs text-muted-foreground">
            Project #: {purchaseOrder.projectNumber}
          </CardContent>
        </Card>

        <Card className="shadow-2xs">
          <CardHeader className="p-4 pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardDescription className="text-xs">
                Delivery Location
              </CardDescription>
              <span className="text-[10px] font-medium text-muted-foreground">
                {resolvedDeliveryMode === "direct_to_site"
                  ? "Direct to Project Site"
                  : resolvedDeliveryMode === "mixed"
                    ? "Site + Warehouse"
                    : "Central Warehouse"}
              </span>
            </div>
            <CardTitle className="truncate text-sm font-semibold" title={purchaseOrder.shippingAddress || purchaseOrder.deliveryLocation}>
              {purchaseOrder.deliveryLocation}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 space-y-0.5 text-xs text-muted-foreground">
            {purchaseOrder.shippingAddress &&
              purchaseOrder.shippingAddress !== purchaseOrder.deliveryLocation && (
                <p className="truncate" title={purchaseOrder.shippingAddress}>
                  {purchaseOrder.shippingAddress}
                </p>
              )}
            <p className="font-mono tabular-nums">
              Due: {purchaseOrder.deliveryDueDate || "Standard delivery"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-primary/20 bg-primary/5 shadow-2xs">
          <CardHeader className="p-4 pb-2">
            <CardDescription className="text-xs font-medium text-primary">
              Grand Total ({purchaseOrder.currency})
            </CardDescription>
            <CardTitle className="font-mono text-lg font-bold text-primary tabular-nums">
              {purchaseOrder.currency} {formatInr(purchaseOrder.grandTotal)}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 pt-0 font-mono text-[11px] text-muted-foreground tabular-nums">
            Subtotal: {formatInr(purchaseOrder.subtotal)} + GST:{" "}
            {formatInr(purchaseOrder.taxAmount)}
          </CardContent>
        </Card>
      </div>

      {/* Compact PO Metadata Strip */}
      <div className="grid gap-3 rounded-lg border bg-card/60 px-4 py-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-0.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            PO Date &amp; Issuance
          </p>
          <p className="font-mono font-medium tabular-nums">
            Created {new Date(purchaseOrder.createdAt).toLocaleDateString("en-IN")}
          </p>
          <p className="text-[11px] text-muted-foreground font-mono tabular-nums">
            {currentRevision.issuedAt
              ? `Issued ${new Date(currentRevision.issuedAt).toLocaleDateString("en-IN")}`
              : "Not yet issued"}
          </p>
        </div>

        <div className="space-y-0.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Source Reference
          </p>
          <div className="flex flex-wrap items-center gap-1.5 font-mono">
            {purchaseOrder.requisitionId && purchaseOrder.requisitionNumber ? (
              <Link
                to={`/procurement/requisitions/${purchaseOrder.requisitionId}`}
                className="font-medium text-primary hover:underline"
              >
                {purchaseOrder.requisitionNumber}
              </Link>
            ) : (
              <span className="text-muted-foreground">Direct PO</span>
            )}
            {purchaseOrder.rfqNumber && (
              <>
                <span className="text-muted-foreground">·</span>
                <span>{purchaseOrder.rfqNumber}</span>
              </>
            )}
          </div>
          {purchaseOrder.notes && (
            <p className="truncate text-[11px] text-muted-foreground" title={purchaseOrder.notes}>
              {purchaseOrder.notes}
            </p>
          )}
        </div>

        <div className="space-y-0.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Created / Approved By
          </p>
          <p className="font-medium">
            {purchaseOrder.createdByName || "Procurement User"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {currentRevision.approvedByName
              ? `Approved by ${currentRevision.approvedByName}`
              : currentRevision.approvedAt
                ? `Approved ${new Date(currentRevision.approvedAt).toLocaleDateString("en-IN")}`
                : "Pending approval"}
          </p>
        </div>

        <div className="space-y-0.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Payment &amp; Delivery Terms
          </p>
          <p className="truncate font-medium" title={purchaseOrder.paymentTerms}>
            {purchaseOrder.paymentTerms || "Standard terms"}
          </p>
          <p className="truncate text-[11px] text-muted-foreground" title={purchaseOrder.deliveryTerms}>
            {purchaseOrder.deliveryTerms} · GST {formatInr(purchaseOrder.taxAmount)}
          </p>
        </div>
      </div>

      {purchaseOrder.status === "short_closed" &&
        purchaseOrder.shortCloseReason && (
          <Alert>
            <Ban className="size-4" />
            <AlertTitle className="text-xs font-semibold">
              Purchase Order Short-Closed
            </AlertTitle>
            <AlertDescription className="text-xs">
              Remaining unreceived balance was formally closed out:{" "}
              <strong>{purchaseOrder.shortCloseReason}</strong>
            </AlertDescription>
          </Alert>
        )}

      {/* Workspace Tabs (Single-Row Scrollable Underline Bar with layoutId) */}
      <Tabs
        value={currentTab}
        onValueChange={handleTabChange}
        className="space-y-4"
      >
        <div className="overflow-x-auto border-b">
          <TabsList className="h-10 w-max justify-start gap-1 rounded-none bg-transparent p-0">
            {PO_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = currentTab === tab.value;
              return (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className="relative h-10 gap-1.5 rounded-none border-b-2 border-transparent bg-transparent px-3 py-2 text-xs font-medium text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none"
                >
                  <Icon className="size-3.5" />
                  <span>{tab.label}</span>
                  <Badge
                    variant="secondary"
                    className="h-4 px-1 font-mono text-[10px] tabular-nums"
                  >
                    {tab.count}
                  </Badge>
                  {isActive && (
                    <motion.span
                      layoutId="po-active-tab-indicator"
                      transition={TRANSITION_FAST}
                      className="absolute inset-x-0 -bottom-0.5 h-0.5 bg-primary"
                    />
                  )}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </div>

        {/* Tab 1: Line Items & Fulfillment */}
        <TabsContent value="items" className="mt-0 space-y-4">
          <motion.div
            key="tab-items"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_FAST}
            className="space-y-4"
          >
            <Card className="overflow-hidden shadow-xs">
              <CardContent className="overflow-x-auto p-0">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="w-12 text-center text-xs">
                        #
                      </TableHead>
                      <TableHead className="text-xs">
                        Item &amp; Specification
                      </TableHead>
                      <TableHead className="text-xs">Brand / Make</TableHead>
                      <TableHead className="whitespace-nowrap text-right text-xs">
                        Ordered
                      </TableHead>
                      <TableHead className="whitespace-nowrap text-right text-xs">
                        Unit Rate
                      </TableHead>
                      <TableHead className="whitespace-nowrap text-right text-xs">
                        GST
                      </TableHead>
                      <TableHead className="whitespace-nowrap text-right text-xs">
                        Total
                      </TableHead>
                      <TableHead className="w-48 text-xs">
                        Fulfillment Progress
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.map((line) => {
                      const ordered = Number(line.quantity) || 0;
                      const accepted = Number(line.acceptedQuantity) || 0;
                      const received = Number(line.receivedQuantity) || 0;
                      const rejected = Number(line.rejectedQuantity) || 0;
                      const pct =
                        ordered > 0
                          ? Math.min(
                              100,
                              Math.round((accepted / ordered) * 100),
                            )
                          : 0;

                      return (
                        <TableRow
                          key={line.id}
                          className="align-top transition-colors duration-150 hover:bg-muted/30"
                        >
                          <TableCell className="py-2.5 text-center font-mono text-xs tabular-nums">
                            {line.lineNumber}
                          </TableCell>
                          <TableCell className="max-w-[340px] py-2.5 whitespace-normal">
                            <div className="space-y-0.5">
                              <div className="text-xs font-semibold text-foreground">
                                {line.itemName}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                                <span>{line.itemCode}</span>
                                {line.destinationType && (
                                  <Badge
                                    variant="secondary"
                                    className="h-4 px-1 text-[9px] font-normal"
                                  >
                                    {line.destinationType === "direct_to_site"
                                      ? "Direct to Site"
                                      : "Warehouse"}
                                  </Badge>
                                )}
                              </div>
                            </div>
                            {line.specification && (
                              <ExpandableSpec text={line.specification} />
                            )}
                          </TableCell>
                          <TableCell className="py-2.5">
                            <Badge
                              variant="outline"
                              className="text-[11px] font-normal"
                            >
                              {line.brandOffered}
                            </Badge>
                            {line.model && (
                              <div className="mt-0.5 text-[11px] text-muted-foreground">
                                {line.model}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="whitespace-nowrap py-2.5 text-right font-mono text-xs font-medium tabular-nums">
                            {formatInr(line.quantity)}{" "}
                            <span className="text-[10px] font-normal text-muted-foreground">
                              {line.unitSymbol}
                            </span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap py-2.5 text-right font-mono text-xs tabular-nums">
                            {formatInr(line.unitRate)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap py-2.5 text-right font-mono text-xs tabular-nums">
                            {line.taxPercent}%
                          </TableCell>
                          <TableCell className="whitespace-nowrap py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                            {formatInr(line.lineTotal)}
                          </TableCell>
                          <TableCell className="py-2.5">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-xs tabular-nums">
                                <span className="font-medium">
                                  {pct}% Accepted
                                </span>
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {accepted} / {ordered} {line.unitSymbol}
                                </span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                                <div
                                  className="h-full bg-emerald-500 transition-all duration-300"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              {(received > accepted ||
                                rejected > 0 ||
                                Number(line.shortClosedQuantity) > 0) && (
                                <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-muted-foreground tabular-nums">
                                  {received > accepted && (
                                    <span>Recd: {received}</span>
                                  )}
                                  {rejected > 0 && (
                                    <span className="font-medium text-destructive">
                                      Rej: {rejected}
                                    </span>
                                  )}
                                  {Number(line.shortClosedQuantity) > 0 && (
                                    <span className="font-medium text-amber-700 dark:text-amber-300">
                                      Short-closed: {line.shortClosedQuantity}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            {/* Terms & Conditions Box */}
            <Card className="shadow-2xs">
              <CardHeader className="p-4 pb-2">
                <CardTitle className="text-sm font-semibold">
                  Commercial Terms &amp; Conditions
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 p-4 pt-1 text-xs">
                <div>
                  <strong>Payment Terms:</strong> {purchaseOrder.paymentTerms}
                </div>
                <div>
                  <strong>Delivery Terms:</strong> {purchaseOrder.deliveryTerms}
                </div>
                {purchaseOrder.notes && (
                  <div>
                    <strong>Special Instructions:</strong> {purchaseOrder.notes}
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>
        </TabsContent>

        {/* Tab 2: Goods Receipts & Inspection */}
        <TabsContent value="receipts" className="mt-0 space-y-4">
          <motion.div
            key="tab-receipts"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_FAST}
            className="space-y-4"
          >
            {goodsReceipts.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center justify-center p-8 text-center">
                  <div className="grid size-12 place-items-center rounded-full bg-muted">
                    <Truck className="size-6 text-muted-foreground" />
                  </div>
                  <h3 className="mt-4 text-sm font-semibold">
                    No Goods Receipts Recorded
                  </h3>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                    Shipments delivered by {purchaseOrder.vendorName} against
                    this purchase order will appear here once recorded.
                  </p>
                  {capabilities.canReceive && (
                    <Button
                      onClick={() => setReceiptSheetOpen(true)}
                      className="mt-4 h-8 gap-1.5 text-xs"
                      size="sm"
                    >
                      <Truck className="size-3.5" /> Record First Delivery
                    </Button>
                  )}
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {goodsReceipts.map((grn) => (
                  <Card key={grn.id} className="overflow-hidden shadow-xs">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b bg-card/60 p-4 pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <CardTitle className="font-mono text-sm font-bold">
                            {grn.grnNumber}
                          </CardTitle>
                          <StatusBadge status={grn.status} />
                        </div>
                        <CardDescription className="mt-1 text-xs">
                          Challan:{" "}
                          <strong className="font-mono">
                            {grn.vendorChallanNumber}
                          </strong>{" "}
                          · Date:{" "}
                          <span className="font-mono tabular-nums">
                            {grn.vendorChallanDate}
                          </span>{" "}
                          · Received by: {grn.receivedByName}
                        </CardDescription>
                      </div>

                      <div className="flex items-center gap-2">
                        {grn.status === "draft" && capabilities.canInspect && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                            onClick={() => {
                              setInspectModalGrn(grn);
                              const initial: Record<
                                string,
                                {
                                  accepted: string;
                                  rejected: string;
                                  reason: string;
                                }
                              > = {};
                              grn.lines.forEach((l) => {
                                initial[l.id] = {
                                  accepted: l.deliveredQuantity,
                                  rejected: "0",
                                  reason: "",
                                };
                              });
                              setInspectionQtys(initial);
                            }}
                          >
                            <ShieldCheck className="size-3.5 text-primary" />{" "}
                            Inspect Shipment
                          </Button>
                        )}
                        {grn.linkedDcId ? (
                          <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                          >
                            <a
                              href={deliveryChallanPdfUrl(grn.linkedDcId)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <FileText className="size-3.5" />
                              Company DC ({grn.linkedDcNumber ?? "PDF"})
                            </a>
                          </Button>
                        ) : (
                          capabilities.canCancelDirectDc &&
                          grn.isPostedToInventory &&
                          grn.lines.some((gl) => {
                            const poLine = lines.find(
                              (pl) => pl.id === gl.purchaseOrderLineId,
                            );
                            return (
                              poLine?.destinationType === "direct_to_site" &&
                              Number(gl.acceptedQuantity) > 0
                            );
                          }) && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1.5 text-xs"
                              disabled={backfillDirectDcMutation.isPending}
                              onClick={() =>
                                backfillDirectDcMutation.mutate(grn.id)
                              }
                            >
                              {backfillDirectDcMutation.isPending ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : (
                                <FileText className="size-3.5" />
                              )}
                              Generate Company DC (PDF)
                            </Button>
                          )
                        )}
                        {capabilities.canCreateRtv &&
                          grn.lines.some(
                            (l) => Number(l.rejectedQuantity) > 0,
                          ) && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1.5 text-xs"
                              onClick={() => {
                                const defaults: Record<
                                  string,
                                  { qty: string; remarks: string }
                                > = {};
                                grn.lines.forEach((l) => {
                                  if (Number(l.rejectedQuantity) > 0) {
                                    defaults[l.id] = {
                                      qty: l.rejectedQuantity,
                                      remarks: l.rejectionReason ?? "",
                                    };
                                  }
                                });
                                setRtvLineQtys(defaults);
                                setRtvResolutionType("replacement");
                                setRtvReason("");
                                setRtvCreateGrn(grn);
                              }}
                            >
                              <RotateCcw className="size-3.5 text-destructive" />{" "}
                              Return Rejected (RTV)
                            </Button>
                          )}
                      </div>
                    </CardHeader>
                    <CardContent className="overflow-x-auto p-0">
                      <Table>
                        <TableHeader className="bg-muted/40">
                          <TableRow>
                            <TableHead className="w-12 text-center text-xs">
                              #
                            </TableHead>
                            <TableHead className="text-xs">
                              PO Line Item
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              Delivered
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              Accepted
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              Rejected
                            </TableHead>
                            <TableHead className="text-xs">
                              Notes &amp; Exceptions
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {grn.lines.map((l) => {
                            const poLine = lines.find(
                              (pl) => pl.id === l.purchaseOrderLineId,
                            );
                            return (
                              <TableRow key={l.id}>
                                <TableCell className="py-2.5 text-center font-mono text-xs tabular-nums">
                                  {l.lineNumber}
                                </TableCell>
                                <TableCell className="py-2.5">
                                  <span className="text-xs font-semibold">
                                    {poLine?.itemName || "Item"}
                                  </span>
                                  {poLine?.brandOffered && (
                                    <span className="ml-2 text-[11px] text-muted-foreground">
                                      ({poLine.brandOffered})
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell className="py-2.5 text-right font-mono text-xs font-medium tabular-nums">
                                  <div>{l.deliveredQuantity}</div>
                                  {Number(l.excessQuantity) > 0 && (
                                    <Badge
                                      variant="outline"
                                      className="mt-0.5 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                                    >
                                      +{l.excessQuantity} Excess
                                    </Badge>
                                  )}
                                </TableCell>
                                <TableCell className="py-2.5 text-right font-mono text-xs font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                                  {l.acceptedQuantity}
                                </TableCell>
                                <TableCell className="py-2.5 text-right font-mono text-xs font-semibold text-destructive tabular-nums">
                                  {l.rejectedQuantity}
                                </TableCell>
                                <TableCell className="space-y-1 py-2.5 text-xs text-muted-foreground">
                                  {l.rejectionReason && (
                                    <div>Rejection: {l.rejectionReason}</div>
                                  )}
                                  {l.excessApprovalReason && (
                                    <div className="text-amber-700 dark:text-amber-300">
                                      Overdelivery: {l.excessApprovalReason}
                                    </div>
                                  )}
                                  {!l.rejectionReason &&
                                    !l.excessApprovalReason &&
                                    "—"}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </motion.div>
        </TabsContent>

        {/* Tab 2b: Direct-to-Site Delivery Challans */}
        <TabsContent value="site-dcs" className="mt-0 space-y-4">
          <motion.div
            key="tab-site-dcs"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_FAST}
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>
                  Company-branded Delivery Challans for Direct-to-Site PO lines.
                </span>
                {resolvedDeliveryMode === "warehouse" && (
                  <Badge variant="outline" className="text-[11px]">
                    Warehouse-Only PO
                  </Badge>
                )}
              </div>
              {capabilities.canCreateDirectDc && (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={openGenerateDirectDcSheet}
                >
                  <Plus className="size-3.5" />
                  Generate Site DC
                </Button>
              )}
            </div>

            {directDeliveryChallans.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center justify-center p-8 text-center">
                  <div className="grid size-12 place-items-center rounded-full bg-muted">
                    <FileText className="size-6 text-muted-foreground" />
                  </div>
                  <div className="mt-4 flex items-center gap-2">
                    <h3 className="text-sm font-semibold">
                      {purchaseOrder.status === "delivered" ||
                      purchaseOrder.status === "closed"
                        ? "PO Already Delivered via GRN"
                        : resolvedDeliveryMode === "warehouse"
                          ? "Central Warehouse Delivery PO"
                          : "No Direct-to-Site Delivery Challans Yet"}
                    </h3>
                  </div>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    {purchaseOrder.status === "delivered" ||
                    purchaseOrder.status === "closed"
                      ? "This PO is already marked Delivered via GRN. Site DCs can only be generated while a Direct-to-Site PO is Issued or Partially Delivered."
                      : resolvedDeliveryMode === "warehouse"
                        ? "All lines on this PO deliver to Central Warehouse (Store). Receive goods using Record Delivery (GRN), then issue to site via Inventory → MIR Queue → Dispatch."
                        : "Generate an official Company Delivery Challan for direct-to-site lines so the Site Engineer can verify POD without seeing vendor identity or PO rates."}
                  </p>
                  {capabilities.canCreateDirectDc ? (
                    <Button
                      onClick={openGenerateDirectDcSheet}
                      className="mt-4 h-8 gap-1.5 text-xs"
                      size="sm"
                    >
                      <Plus className="size-3.5" /> Generate Site DC
                    </Button>
                  ) : (
                    resolvedDeliveryMode === "warehouse" &&
                    capabilities.canReceive && (
                      <Button
                        onClick={() => setReceiptSheetOpen(true)}
                        variant="outline"
                        className="mt-4 h-8 gap-1.5 text-xs"
                        size="sm"
                      >
                        <Truck className="size-3.5" /> Record Delivery (GRN)
                      </Button>
                    )
                  )}
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {directDeliveryChallans.map((dc) => (
                  <Card key={dc.id} className="overflow-hidden shadow-xs">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b bg-card/60 p-4 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <CardTitle className="font-mono text-sm font-bold">
                            {dc.dcNumber}
                          </CardTitle>
                          <StatusBadge status={dc.status} />
                          <Badge variant="secondary" className="text-xs font-normal">
                            Direct Delivery
                          </Badge>
                        </div>
                        <CardDescription className="mt-1 text-xs">
                          {dc.vendorChallanNumber && (
                            <>
                              Vendor Challan:{" "}
                              <strong className="font-mono">
                                {dc.vendorChallanNumber}
                              </strong>{" "}
                              ·{" "}
                            </>
                          )}
                          Dispatched by {dc.dispatchedByName} on{" "}
                          <span className="font-mono tabular-nums">
                            {new Date(dc.dispatchedAt).toLocaleDateString("en-IN")}
                          </span>
                          {dc.vehicleNumber && <> · Vehicle: {dc.vehicleNumber}</>}
                          {dc.transporterName && <> · {dc.transporterName}</>}
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {dc.hasPdf && (
                          <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                          >
                            <a
                              href={deliveryChallanPdfUrl(dc.id)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <Download className="size-3.5" />
                              Company DC PDF
                            </a>
                          </Button>
                        )}
                        {dc.hasPodPhoto && (
                          <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                          >
                            <a
                              href={deliveryChallanPodPhotoUrl(dc.id)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <ImageIcon className="size-3.5" />
                              POD Photo
                            </a>
                          </Button>
                        )}
                        {dc.status === "dispatched" &&
                          capabilities.canCancelDirectDc && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1.5 text-xs text-destructive hover:text-destructive"
                              onClick={() => {
                                setCancelDirectDcTarget(dc);
                                setCancelDirectDcReason("");
                              }}
                            >
                              <XCircle className="size-3.5" />
                              Cancel DC
                            </Button>
                          )}
                      </div>
                    </CardHeader>
                    <CardContent className="overflow-x-auto p-0">
                      <Table>
                        <TableHeader className="bg-muted/40">
                          <TableRow>
                            <TableHead className="w-12 text-center text-xs">
                              #
                            </TableHead>
                            <TableHead className="text-xs">Item</TableHead>
                            <TableHead className="text-right text-xs">
                              Dispatched
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              Site Verified
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              Damaged / Short
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {dc.lines.map((l) => (
                            <TableRow key={l.id}>
                              <TableCell className="py-2 text-center font-mono text-xs tabular-nums">
                                {l.lineNumber}
                              </TableCell>
                              <TableCell className="py-2 text-xs">
                                <span className="font-mono font-medium">
                                  {l.itemCode}
                                </span>{" "}
                                — {l.itemName}
                              </TableCell>
                              <TableCell className="py-2 text-right font-mono text-xs tabular-nums">
                                {l.dispatchedQty} {l.unitSymbol}
                              </TableCell>
                              <TableCell className="py-2 text-right font-mono text-xs text-emerald-600 tabular-nums dark:text-emerald-400">
                                {l.verifiedReceivedQty} {l.unitSymbol}
                              </TableCell>
                              <TableCell className="py-2 text-right font-mono text-xs text-destructive tabular-nums">
                                {l.damagedOrShortQty} {l.unitSymbol}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </motion.div>
        </TabsContent>

        {/* Tab 3: Vendor Dispatches */}
        <TabsContent value="dispatches" className="mt-0 space-y-4">
          <motion.div
            key="tab-dispatches"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_FAST}
          >
            {dispatches.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                  <Send className="mb-3 size-8 text-muted-foreground/40" />
                  <p className="text-sm font-medium">
                    No vendor dispatches logged yet
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                    Dispatch the issued PO PDF directly to the vendor via Email
                    or WhatsApp to maintain a complete delivery audit trail.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <Card className="overflow-hidden shadow-xs">
                <CardContent className="overflow-x-auto p-0">
                  <Table>
                    <TableHeader className="bg-muted/40">
                      <TableRow>
                        <TableHead className="text-xs">Channel</TableHead>
                        <TableHead className="text-xs">Recipient</TableHead>
                        <TableHead className="text-xs">Status</TableHead>
                        <TableHead className="text-xs">Sent By</TableHead>
                        <TableHead className="text-xs">
                          Timestamp / Details
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {dispatches.map((d) => (
                        <TableRow key={d.id}>
                          <TableCell className="py-2.5">
                            <Badge variant="outline" className="text-[11px]">
                              {d.channel === "email"
                                ? "Email (PDF)"
                                : d.channel === "whatsapp_msg91"
                                  ? "WhatsApp (MSG91)"
                                  : "WhatsApp (Manual)"}
                            </Badge>
                          </TableCell>
                          <TableCell className="py-2.5">
                            <div className="text-xs font-medium">
                              {d.recipientName}
                            </div>
                            <div className="font-mono text-[11px] text-muted-foreground">
                              {d.recipientContact}
                            </div>
                          </TableCell>
                          <TableCell className="py-2.5">
                            <StatusBadge status={d.status} />
                          </TableCell>
                          <TableCell className="py-2.5 text-xs">
                            {d.sentByName}
                          </TableCell>
                          <TableCell className="py-2.5 font-mono text-xs text-muted-foreground tabular-nums">
                            <div>
                              {new Date(
                                d.sentAt || d.createdAt,
                              ).toLocaleString()}
                            </div>
                            {d.errorMessage && (
                              <div className="font-sans text-destructive">
                                {d.errorMessage}
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
          </motion.div>
        </TabsContent>

        {/* Tab 4: Supplier Returns (RTV) */}
        <TabsContent value="returns" className="mt-0 space-y-4">
          <motion.div
            key="tab-returns"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_FAST}
            className="space-y-4"
          >
            {supplierReturns.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                  <RotateCcw className="mb-3 size-8 text-muted-foreground/40" />
                  <p className="text-sm font-medium">
                    No supplier returns (RTV) recorded
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                    Rejected quantities on a Goods Receipt can be returned via
                    RTV for replacement or credit note settlement.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {supplierReturns.map((rtv) => (
                  <Card key={rtv.id} className="overflow-hidden shadow-xs">
                    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b bg-card/60 p-4 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <CardTitle className="font-mono text-sm font-bold">
                            {rtv.rtvNumber}
                          </CardTitle>
                          <StatusBadge status={rtv.status} />
                          <Badge
                            variant="secondary"
                            className="text-[11px] capitalize"
                          >
                            {rtv.resolutionType.replaceAll("_", " ")}
                          </Badge>
                        </div>
                        <CardDescription className="mt-1 text-xs">
                          GRN:{" "}
                          <strong className="font-mono">{rtv.grnNumber}</strong>{" "}
                          · Reason: {rtv.reason}
                          {rtv.creditNoteReference && (
                            <>
                              {" "}
                              · Credit Note:{" "}
                              <strong className="font-mono">
                                {rtv.creditNoteReference}
                              </strong>
                            </>
                          )}
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {rtv.hasPdf && (
                          <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs"
                          >
                            <a
                              href={supplierReturnPdfUrl(rtv.id)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <Download className="mr-1.5 size-3.5" /> Challan
                              PDF
                            </a>
                          </Button>
                        )}
                        {rtv.status === "draft" &&
                          capabilities.canCreateRtv && (
                            <Button
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() => {
                                setRtvCarrier("");
                                setRtvVehicle("");
                                setRtvDispatchDate(
                                  new Date().toISOString().slice(0, 10),
                                );
                                setRtvDispatchTarget(rtv);
                              }}
                            >
                              <Truck className="mr-1.5 size-3.5" /> Dispatch RTV
                            </Button>
                          )}
                        {rtv.status === "dispatched" &&
                          rtv.resolutionType === "replacement" &&
                          capabilities.canCreateRtv && (
                            <Button
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() => {
                                const defaults: Record<string, string> = {};
                                rtv.lines.forEach((l) => {
                                  const rem = Math.max(
                                    0,
                                    Number(l.returnQuantity) -
                                      Number(l.replacementReceivedQuantity),
                                  );
                                  defaults[l.id] = rem > 0 ? String(rem) : "0";
                                });
                                setRtvReplacementQtys(defaults);
                                setRtvReplacementTarget(rtv);
                              }}
                            >
                              <PackageCheck className="mr-1.5 size-3.5" />{" "}
                              Record Replacement
                            </Button>
                          )}
                        {rtv.status === "dispatched" &&
                          (rtv.resolutionType === "credit_note" ||
                            rtv.resolutionType === "deduction") &&
                          capabilities.canCreateRtv && (
                            <Button
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() => {
                                setRtvCreditRef("");
                                setRtvCreditTarget(rtv);
                              }}
                            >
                              <CheckCircle2 className="mr-1.5 size-3.5" />{" "}
                              Settle Credit
                            </Button>
                          )}
                      </div>
                    </CardHeader>
                    <CardContent className="overflow-x-auto p-0">
                      <Table>
                        <TableHeader className="bg-muted/40">
                          <TableRow>
                            <TableHead className="text-xs">Item</TableHead>
                            <TableHead className="text-xs">
                              Brand / Make
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              Return Qty
                            </TableHead>
                            <TableHead className="text-right text-xs">
                              Replacement Recd
                            </TableHead>
                            <TableHead className="text-xs">Remarks</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {rtv.lines.map((l) => (
                            <TableRow key={l.id}>
                              <TableCell className="py-2.5 text-xs font-medium">
                                {l.itemName}
                                <span className="ml-1.5 font-mono text-muted-foreground">
                                  ({l.itemCode})
                                </span>
                              </TableCell>
                              <TableCell className="py-2.5 text-xs">
                                {l.brandOffered}
                              </TableCell>
                              <TableCell className="py-2.5 text-right font-mono text-xs font-semibold tabular-nums">
                                {l.returnQuantity} {l.unitSymbol}
                              </TableCell>
                              <TableCell className="py-2.5 text-right font-mono text-xs font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                                {l.replacementReceivedQuantity} {l.unitSymbol}
                              </TableCell>
                              <TableCell className="py-2.5 text-xs text-muted-foreground">
                                {l.remarks || "—"}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </motion.div>
        </TabsContent>

        {/* Tab 5: Revision History */}
        <TabsContent value="history" className="mt-0 space-y-4">
          <motion.div
            key="tab-history"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_FAST}
          >
            <Card className="shadow-xs">
              <CardHeader className="border-b bg-card/60 p-4 pb-3">
                <CardTitle className="text-sm font-semibold">
                  Document Revisions Timeline
                </CardTitle>
                <CardDescription className="text-xs">
                  Immutable audit history of all amendments and approval
                  decisions.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                <div className="divide-y">
                  {revisions.map((rev) => (
                    <div
                      key={rev.id}
                      className="space-y-1.5 py-4 first:pt-3 last:pb-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant="outline"
                            className="font-mono text-xs"
                          >
                            Revision R{rev.revisionNumber}
                          </Badge>
                          <StatusBadge status={rev.status} />
                          {rev.revisionNumber ===
                            currentRevision.revisionNumber && (
                            <span className="text-xs font-medium text-primary">
                              (Current)
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-sm font-semibold tabular-nums">
                          {purchaseOrder.currency} {formatInr(rev.grandTotal)}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>Prepared by: {rev.preparedByName}</span>
                        {rev.submittedAt && (
                          <span className="font-mono tabular-nums">
                            Submitted:{" "}
                            {new Date(rev.submittedAt).toLocaleString()}
                          </span>
                        )}
                        {rev.approvedAt && (
                          <span className="font-mono text-emerald-600 tabular-nums dark:text-emerald-400">
                            Approved:{" "}
                            {new Date(rev.approvedAt).toLocaleString()}
                          </span>
                        )}
                        {rev.issuedAt && (
                          <span className="font-mono font-medium text-primary tabular-nums">
                            Issued: {new Date(rev.issuedAt).toLocaleString()}
                          </span>
                        )}
                      </div>

                      {rev.changeReason && (
                        <div className="rounded bg-muted/40 p-2 text-xs">
                          <strong>Amendment Reason:</strong> {rev.changeReason}
                        </div>
                      )}

                      {rev.approvalNotes && (
                        <div className="rounded border border-emerald-500/20 bg-emerald-500/5 p-2 text-xs text-emerald-700 dark:text-emerald-300">
                          <strong>Approval Notes:</strong> {rev.approvalNotes}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </motion.div>
        </TabsContent>
      </Tabs>

      {/* Generate Direct-to-Site Company DC Sheet */}
      <Sheet open={directDcSheetOpen} onOpenChange={setDirectDcSheetOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl"
        >
          <SheetHeader>
            <SheetTitle className="text-base font-semibold">
              Generate Site Delivery Challan — {purchaseOrder.poNumber}
            </SheetTitle>
            <SheetDescription className="text-xs">
              Issue a Company Delivery Challan for direct-to-site PO lines. The
              generated A5 PDF shows company branding &amp; item quantities only
              (vendor identity and PO pricing are omitted).
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-5 pt-5">
            {createDirectDcMutation.isError && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" />
                <AlertTitle className="text-xs font-semibold">
                  Unable to Generate Site DC
                </AlertTitle>
                <AlertDescription className="text-xs">
                  {getApiErrorMessage(createDirectDcMutation.error)}
                </AlertDescription>
              </Alert>
            )}

            <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 text-xs sm:grid-cols-2">
              <div>
                <p className="text-[10px] uppercase text-muted-foreground">
                  PO Reference
                </p>
                <p className="font-mono font-semibold">
                  {purchaseOrder.poNumber} · {purchaseOrder.title}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-muted-foreground">
                  Project &amp; Destination Site
                </p>
                <p className="font-medium">
                  {purchaseOrder.projectTitle} ({purchaseOrder.projectNumber})
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {purchaseOrder.deliveryLocation}
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Dispatch Date
                </Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={directDcDispatchDate}
                  onChange={(e) => setDirectDcDispatchDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Vendor Challan # (Internal Audit Ref)
                </Label>
                <Input
                  className="h-9 font-mono text-xs"
                  placeholder="Optional supplier challan / LR slip #"
                  value={directDcVendorChallan}
                  onChange={(e) => setDirectDcVendorChallan(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Vehicle Number (Optional)
                </Label>
                <Input
                  className="h-9 font-mono text-xs"
                  placeholder="e.g. GJ-01-XX-9001"
                  value={directDcVehicle}
                  onChange={(e) => setDirectDcVehicle(e.target.value.toUpperCase())}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Transporter / LR # (Optional)
                </Label>
                <Input
                  className="h-9 text-xs"
                  placeholder="Transporter name or LR number"
                  value={directDcTransporter}
                  onChange={(e) => setDirectDcTransporter(e.target.value)}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">
                  Site Receiver Name (Optional)
                </Label>
                <Input
                  className="h-9 text-xs"
                  placeholder="Assigned Site Engineer name"
                  value={directDcReceiver}
                  onChange={(e) => setDirectDcReceiver(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Delivery Notes / Gate Instructions (Optional)
              </Label>
              <Textarea
                rows={2}
                className="text-sm"
                placeholder="Unloading instructions or site remarks..."
                value={directDcNotes}
                onChange={(e) => setDirectDcNotes(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold">
                Direct-to-Site PO Lines *
              </Label>
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="text-xs">Item</TableHead>
                      <TableHead className="text-right text-xs">
                        Ordered
                      </TableHead>
                      <TableHead className="text-right text-xs">
                        Remaining
                      </TableHead>
                      <TableHead className="w-36 text-right text-xs">
                        Dispatch Qty
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {directSiteLines
                      .filter(
                        (l) =>
                          Number(l.remainingDirectDispatchableQty ?? 0) > 0,
                      )
                      .map((line) => {
                        const rem = Number(
                          line.remainingDirectDispatchableQty ?? 0,
                        );
                        const val = directDcQtys[line.id] ?? "";
                        const num = Number(val);
                        const invalid =
                          val !== "" && (Number.isNaN(num) || num < 0 || num > rem);
                        return (
                          <TableRow key={line.id}>
                            <TableCell className="py-2.5 text-xs">
                              <div className="font-semibold text-foreground">
                                {line.itemName}
                              </div>
                              <div className="font-mono text-[11px] text-muted-foreground">
                                {line.itemCode}
                              </div>
                            </TableCell>
                            <TableCell className="py-2.5 text-right font-mono text-xs tabular-nums">
                              {line.quantity} {line.unitSymbol}
                            </TableCell>
                            <TableCell className="py-2.5 text-right font-mono text-xs font-medium tabular-nums">
                              {line.remainingDirectDispatchableQty}{" "}
                              {line.unitSymbol}
                            </TableCell>
                            <TableCell className="py-2.5 text-right">
                              <Input
                                type="text"
                                inputMode="decimal"
                                className={cn(
                                  "h-8 font-mono text-xs tabular-nums text-right",
                                  invalid && "border-destructive",
                                )}
                                value={val}
                                onChange={(e) =>
                                  setDirectDcQtys((prev) => ({
                                    ...prev,
                                    [line.id]: e.target.value,
                                  }))
                                }
                              />
                            </TableCell>
                          </TableRow>
                        );
                      })}
                  </TableBody>
                </Table>
              </div>
            </div>
          </SheetBody>

          <SheetFooter className="flex-row justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDirectDcSheetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                createDirectDcMutation.isPending ||
                !Object.values(directDcQtys).some((q) => Number(q) > 0)
              }
              onClick={() => createDirectDcMutation.mutate()}
            >
              {createDirectDcMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Generate Company DC &amp; PDF
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Cancel Direct Site DC Dialog */}
      <Dialog
        open={Boolean(cancelDirectDcTarget)}
        onOpenChange={(open) => {
          if (!open) setCancelDirectDcTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-mono text-base font-semibold">
              Cancel Site DC — {cancelDirectDcTarget?.dcNumber}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Cancelling an unverified Direct-to-Site Delivery Challan releases
              its in-transit hold cleanly so quantities return to open demand.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="cancelDirectReason" className="text-xs font-semibold">
              Cancellation Reason *
            </Label>
            <Textarea
              id="cancelDirectReason"
              rows={3}
              className="text-sm"
              placeholder="Explain why this direct dispatch is being cancelled…"
              value={cancelDirectDcReason}
              onChange={(e) => setCancelDirectDcReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCancelDirectDcTarget(null)}
            >
              Keep DC
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={
                cancelDirectDcMutation.isPending ||
                cancelDirectDcReason.trim().length < 3
              }
              onClick={() => cancelDirectDcMutation.mutate()}
            >
              {cancelDirectDcMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Confirm Cancel DC
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Goods Receipt Sheet */}
      <GoodsReceiptSheet
        open={receiptSheetOpen}
        onOpenChange={setReceiptSheetOpen}
        purchaseOrder={purchaseOrder}
        lines={lines}
        canApproveOverdelivery={capabilities.canApproveOverdelivery}
      />

      {/* Approval Dialog */}
      <Dialog open={approveDialogOpen} onOpenChange={setApproveDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Approve Purchase Order
            </DialogTitle>
            <DialogDescription className="text-xs">
              Authorize revision R{currentRevision.revisionNumber} of{" "}
              {purchaseOrder.poNumber}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="appNotes" className="text-xs font-semibold">
              Approval Notes / Audit Remarks (Optional)
            </Label>
            <Textarea
              id="appNotes"
              className="text-sm"
              placeholder="e.g. Terms negotiated and approved for immediate procurement"
              value={approvalNotes}
              onChange={(e) => setApprovalNotes(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter className="border-t pt-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setApproveDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              onClick={() => approveMutation.mutate()}
              disabled={approveMutation.isPending}
            >
              {approveMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {approveMutation.isPending ? "Approving…" : "Confirm Approval"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Amendment Dialog */}
      <Dialog open={amendDialogOpen} onOpenChange={setAmendDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Create Purchase Order Amendment
            </DialogTitle>
            <DialogDescription className="text-xs">
              Spawns Revision R{purchaseOrder.currentRevisionNumber + 1} with an
              immutable audit trail.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="amendR" className="text-xs font-semibold">
              Reason for Amendment <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="amendR"
              className="text-sm"
              placeholder="e.g. Quantity adjusted as per site engineering change order #12"
              value={amendReason}
              onChange={(e) => setAmendReason(e.target.value)}
              rows={3}
              required
            />
          </div>
          <DialogFooter className="border-t pt-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setAmendDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              onClick={() => amendMutation.mutate()}
              disabled={
                amendMutation.isPending || amendReason.trim().length < 5
              }
            >
              {amendMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {amendMutation.isPending ? "Creating…" : "Create Amendment Draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancellation Dialog */}
      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Cancel Purchase Order
            </DialogTitle>
            <DialogDescription className="text-xs">
              Cancelling is permitted only when no accepted deliveries exist.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="cancR" className="text-xs font-semibold">
              Cancellation Reason <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="cancR"
              className="text-sm"
              placeholder="e.g. Project scope revised; material no longer required"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              rows={3}
              required
            />
          </div>
          <DialogFooter className="border-t pt-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCancelDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-9 text-xs"
              onClick={() => cancelMutation.mutate()}
              disabled={
                cancelMutation.isPending || cancelReason.trim().length < 5
              }
            >
              {cancelMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {cancelMutation.isPending
                ? "Cancelling…"
                : "Confirm Cancellation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Inspection Modal (Pinned Header & Footer) */}
      {inspectModalGrn && (
        <Dialog
          open={Boolean(inspectModalGrn)}
          onOpenChange={() => setInspectModalGrn(null)}
        >
          <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
            <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <DialogTitle className="font-mono text-base font-semibold">
                Shipment Inspection: {inspectModalGrn.grnNumber}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Challan {inspectModalGrn.vendorChallanNumber} · Verify accepted
                vs. rejected quantities.
              </DialogDescription>
            </DialogHeader>
            <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
              {inspectModalGrn.lines.map((l) => {
                const poLine = lines.find(
                  (pl) => pl.id === l.purchaseOrderLineId,
                );
                const current = inspectionQtys[l.id] ?? {
                  accepted: l.deliveredQuantity,
                  rejected: "0",
                  reason: "",
                };

                return (
                  <div key={l.id} className="space-y-2.5 rounded-lg border p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">{poLine?.itemName}</span>
                      <span className="font-mono text-muted-foreground tabular-nums">
                        Delivered: {l.deliveredQuantity}
                      </span>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold">
                          Accepted Qty
                        </Label>
                        <Input
                          type="number"
                          step="0.0001"
                          className="h-8 font-mono text-xs tabular-nums"
                          value={current.accepted}
                          onChange={(e) =>
                            setInspectionQtys((prev) => ({
                              ...prev,
                              [l.id]: { ...current, accepted: e.target.value },
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs font-semibold">
                          Rejected Qty
                        </Label>
                        <Input
                          type="number"
                          step="0.0001"
                          className="h-8 font-mono text-xs tabular-nums"
                          value={current.rejected}
                          onChange={(e) =>
                            setInspectionQtys((prev) => ({
                              ...prev,
                              [l.id]: { ...current, rejected: e.target.value },
                            }))
                          }
                        />
                      </div>
                      {Number(current.rejected) > 0 && (
                        <div className="space-y-1 sm:col-span-2">
                          <Label className="text-xs font-semibold text-destructive">
                            Rejection Reason{" "}
                            <span className="text-destructive">*</span>
                          </Label>
                          <Input
                            className="h-8 text-xs"
                            placeholder="Reason for rejection"
                            value={current.reason}
                            onChange={(e) =>
                              setInspectionQtys((prev) => ({
                                ...prev,
                                [l.id]: { ...current, reason: e.target.value },
                              }))
                            }
                            required
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <DialogFooter className="shrink-0 border-t bg-card px-6 py-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setInspectModalGrn(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                onClick={() => inspectMutation.mutate()}
                disabled={inspectMutation.isPending}
              >
                {inspectMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {inspectMutation.isPending ? "Saving…" : "Save Inspection"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Short-Close PO Dialog */}
      <Dialog open={shortCloseOpen} onOpenChange={setShortCloseOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Short-Close Purchase Order
            </DialogTitle>
            <DialogDescription className="text-xs">
              Close out remaining undelivered quantities on{" "}
              {purchaseOrder.poNumber}. Already accepted quantities remain
              intact and future GRNs will be blocked.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="shortCloseR" className="text-xs font-semibold">
              Short-Close Reason <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="shortCloseR"
              className="text-sm"
              placeholder="e.g. Vendor unable to supply remaining stock; sourced balance elsewhere"
              value={shortCloseReason}
              onChange={(e) => setShortCloseReason(e.target.value)}
              rows={3}
              required
            />
          </div>
          <DialogFooter className="border-t pt-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setShortCloseOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              onClick={() => shortCloseMutation.mutate()}
              disabled={
                shortCloseMutation.isPending ||
                shortCloseReason.trim().length < 3
              }
            >
              {shortCloseMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {shortCloseMutation.isPending
                ? "Short-Closing…"
                : "Confirm Short-Close"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Send PO to Vendor Sheet (Pinned Header & Footer) */}
      <Sheet open={dispatchSheetOpen} onOpenChange={setDispatchSheetOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-lg"
        >
          <SheetHeader className="shrink-0 border-b bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Send PO to Vendor
            </SheetTitle>
            <SheetDescription className="text-xs">
              Dispatch {purchaseOrder.poNumber} (R
              {currentRevision.revisionNumber}) with recipient preview and full
              audit logging.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Delivery Channel</Label>
              <Select
                value={dispatchChannel}
                onValueChange={(val) => {
                  const nextChannel = val as
                    | "email"
                    | "whatsapp_msg91"
                    | "whatsapp_manual";
                  setDispatchChannel(nextChannel);
                  if (nextChannel === "email" && vendorContact?.email) {
                    setDispatchRecipientContact(vendorContact.email);
                  } else if (nextChannel !== "email" && vendorContact?.phone) {
                    setDispatchRecipientContact(vendorContact.phone);
                  }
                }}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="email" className="text-xs">
                    <span className="flex items-center gap-2">
                      <Mail className="size-3.5" /> Email with PO PDF Attachment
                    </span>
                  </SelectItem>
                  <SelectItem value="whatsapp_msg91" className="text-xs">
                    <span className="flex items-center gap-2">
                      <MessageSquare className="size-3.5" /> WhatsApp via MSG91
                      (Auto-Fallback)
                    </span>
                  </SelectItem>
                  <SelectItem value="whatsapp_manual" className="text-xs">
                    <span className="flex items-center gap-2">
                      <MessageSquare className="size-3.5" /> WhatsApp Web
                      (Manual Open)
                    </span>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dispName" className="text-xs font-semibold">
                Recipient Name
              </Label>
              <Input
                id="dispName"
                className="h-9 text-sm"
                value={dispatchRecipientName}
                onChange={(e) => setDispatchRecipientName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dispContact" className="text-xs font-semibold">
                {dispatchChannel === "email"
                  ? "Email Address"
                  : "WhatsApp Number"}
              </Label>
              <Input
                id="dispContact"
                className="h-9 font-mono text-sm"
                placeholder={
                  dispatchChannel === "email"
                    ? "vendor@example.com"
                    : "+91 98XXXXXXXX"
                }
                value={dispatchRecipientContact}
                onChange={(e) => setDispatchRecipientContact(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dispMsg" className="text-xs font-semibold">
                Custom Message Note (Optional)
              </Label>
              <Textarea
                id="dispMsg"
                className="text-sm"
                rows={3}
                placeholder="Include delivery schedule reminders or dock instructions..."
                value={dispatchCustomMessage}
                onChange={(e) => setDispatchCustomMessage(e.target.value)}
              />
            </div>
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setDispatchSheetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              onClick={() => dispatchVendorMutation.mutate()}
              disabled={
                dispatchVendorMutation.isPending ||
                !dispatchRecipientName.trim() ||
                !dispatchRecipientContact.trim()
              }
            >
              {dispatchVendorMutation.isPending ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <Send className="mr-1.5 size-3.5" />
              )}
              {dispatchVendorMutation.isPending ? "Sending…" : "Send PO Now"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Create Supplier Return (RTV) Dialog (Pinned Header & Footer) */}
      {rtvCreateGrn && (
        <Dialog
          open={Boolean(rtvCreateGrn)}
          onOpenChange={(open) => {
            if (!open) setRtvCreateGrn(null);
          }}
        >
          <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
            <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <DialogTitle className="text-base font-semibold">
                Create Supplier Return (RTV)
              </DialogTitle>
              <DialogDescription className="text-xs">
                Return rejected material from {rtvCreateGrn.grnNumber} back to{" "}
                {purchaseOrder.vendorName}.
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Resolution Type
                  </Label>
                  <Select
                    value={rtvResolutionType}
                    onValueChange={(v) =>
                      setRtvResolutionType(
                        v as "replacement" | "credit_note" | "deduction",
                      )
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="replacement" className="text-xs">
                        Vendor Replacement
                      </SelectItem>
                      <SelectItem value="credit_note" className="text-xs">
                        Credit Note
                      </SelectItem>
                      <SelectItem value="deduction" className="text-xs">
                        Invoice Deduction
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rtvReason" className="text-xs font-semibold">
                    Return Reason <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="rtvReason"
                    className="h-9 text-sm"
                    placeholder="e.g. Damaged valves / wrong spec"
                    value={rtvReason}
                    onChange={(e) => setRtvReason(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="space-y-2.5">
                {rtvCreateGrn.lines
                  .filter((l) => Number(l.rejectedQuantity) > 0)
                  .map((l) => {
                    const poLine = lines.find(
                      (pl) => pl.id === l.purchaseOrderLineId,
                    );
                    const state = rtvLineQtys[l.id] ?? {
                      qty: l.rejectedQuantity,
                      remarks: "",
                    };
                    return (
                      <div
                        key={l.id}
                        className="space-y-2 rounded-lg border p-3"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold">
                            {poLine?.itemName ?? "Item"}
                          </span>
                          <span className="font-mono text-destructive tabular-nums">
                            Max Rejected: {l.rejectedQuantity}
                          </span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                              Return Qty
                            </Label>
                            <Input
                              type="number"
                              step="0.0001"
                              min="0"
                              max={l.rejectedQuantity}
                              className="h-8 font-mono text-xs tabular-nums"
                              value={state.qty}
                              onChange={(e) =>
                                setRtvLineQtys((prev) => ({
                                  ...prev,
                                  [l.id]: { ...state, qty: e.target.value },
                                }))
                              }
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold">
                              Line Remarks
                            </Label>
                            <Input
                              className="h-8 text-xs"
                              value={state.remarks}
                              onChange={(e) =>
                                setRtvLineQtys((prev) => ({
                                  ...prev,
                                  [l.id]: { ...state, remarks: e.target.value },
                                }))
                              }
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            <DialogFooter className="shrink-0 border-t bg-card px-6 py-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setRtvCreateGrn(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                onClick={() => createRtvMutation.mutate()}
                disabled={
                  createRtvMutation.isPending || rtvReason.trim().length < 3
                }
              >
                {createRtvMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {createRtvMutation.isPending ? "Creating…" : "Create RTV Draft"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Dispatch RTV Dialog */}
      {rtvDispatchTarget && (
        <Dialog
          open={Boolean(rtvDispatchTarget)}
          onOpenChange={(open) => {
            if (!open) setRtvDispatchTarget(null);
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="font-mono text-base font-semibold">
                Dispatch RTV {rtvDispatchTarget.rtvNumber}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Generates the Return Challan PDF and marks the shipment in
                transit to the vendor.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Dispatch Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-sm tabular-nums"
                  value={rtvDispatchDate}
                  onChange={(e) => setRtvDispatchDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Transporter / Courier (Optional)
                </Label>
                <Input
                  className="h-9 text-sm"
                  value={rtvCarrier}
                  onChange={(e) => setRtvCarrier(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Vehicle Number (Optional)
                </Label>
                <Input
                  className="h-9 font-mono text-sm"
                  value={rtvVehicle}
                  onChange={(e) => setRtvVehicle(e.target.value)}
                />
              </div>
            </div>
            <DialogFooter className="border-t pt-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setRtvDispatchTarget(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                onClick={() => dispatchRtvMutation.mutate()}
                disabled={dispatchRtvMutation.isPending || !rtvDispatchDate}
              >
                {dispatchRtvMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {dispatchRtvMutation.isPending
                  ? "Dispatching…"
                  : "Dispatch & Generate Challan"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Record RTV Replacement Dialog (Pinned Header & Footer) */}
      {rtvReplacementTarget && (
        <Dialog
          open={Boolean(rtvReplacementTarget)}
          onOpenChange={(open) => {
            if (!open) setRtvReplacementTarget(null);
          }}
        >
          <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
            <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <DialogTitle className="font-mono text-base font-semibold">
                Record Replacement: {rtvReplacementTarget.rtvNumber}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Accept vendor replacement units against returned quantities.
              </DialogDescription>
            </DialogHeader>
            <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
              {rtvReplacementTarget.lines.map((l) => (
                <div key={l.id} className="space-y-1.5 rounded-lg border p-3">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold">{l.itemName}</span>
                    <span className="font-mono text-muted-foreground tabular-nums">
                      Returned: {l.returnQuantity} · Recd:{" "}
                      {l.replacementReceivedQuantity}
                    </span>
                  </div>
                  <Input
                    type="number"
                    step="0.0001"
                    min="0"
                    className="h-8 font-mono text-xs tabular-nums"
                    value={rtvReplacementQtys[l.id] ?? "0"}
                    onChange={(e) =>
                      setRtvReplacementQtys((prev) => ({
                        ...prev,
                        [l.id]: e.target.value,
                      }))
                    }
                  />
                </div>
              ))}
            </div>
            <DialogFooter className="shrink-0 border-t bg-card px-6 py-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setRtvReplacementTarget(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                onClick={() => replacementRtvMutation.mutate()}
                disabled={replacementRtvMutation.isPending}
              >
                {replacementRtvMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {replacementRtvMutation.isPending
                  ? "Saving…"
                  : "Confirm Replacement"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Settle RTV Credit Note Dialog */}
      {rtvCreditTarget && (
        <Dialog
          open={Boolean(rtvCreditTarget)}
          onOpenChange={(open) => {
            if (!open) setRtvCreditTarget(null);
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="font-mono text-base font-semibold">
                Settle Credit / Deduction: {rtvCreditTarget.rtvNumber}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Record the vendor credit note or invoice deduction reference to
                close this RTV.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <Label htmlFor="creditRef" className="text-xs font-semibold">
                Credit Note / Deduction Reference{" "}
                <span className="text-destructive">*</span>
              </Label>
              <Input
                id="creditRef"
                className="h-9 font-mono text-sm"
                placeholder="e.g. CN-2026-0891"
                value={rtvCreditRef}
                onChange={(e) => setRtvCreditRef(e.target.value)}
                required
              />
            </div>
            <DialogFooter className="border-t pt-3">
              <Button
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setRtvCreditTarget(null)}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="h-9 text-xs"
                onClick={() => settleCreditRtvMutation.mutate()}
                disabled={
                  settleCreditRtvMutation.isPending ||
                  rtvCreditRef.trim().length < 2
                }
              >
                {settleCreditRtvMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {settleCreditRtvMutation.isPending
                  ? "Settling…"
                  : "Confirm Settlement"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </main>
  );
}
