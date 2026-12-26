import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Copy,
  FileCheck2,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  Search,
  Send,
  X,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { getApiErrorMessage } from "@/api/client";
import {
  createPurchaseOrderFromRequisition,
  createPurchaseOrdersFromAwards,
} from "@/api/purchaseOrders";
import {
  addRfqVendors,
  approveProcurementRequisition,
  createProcurementRfq,
  procurementWorkspaceQuery,
  recordVendorOffer,
  selectSplitAwards,
  selectVendorOffer,
  type Equivalence,
  type ProcurementWorkspace,
} from "@/api/procurement";
import { priceInquiryDetailQuery } from "@/api/priceInquiry";
import {
  buildRfqEmailMessage,
  buildRfqInquiryMessage,
  copyTextWithFallback,
} from "@/lib/rfqInquiryMessage";
import { PriceInquirySheet } from "./PriceInquirySheet";
import { PriceComparisonSheet } from "./PriceComparisonSheet";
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
import { Checkbox } from "@/components/ui/checkbox";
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
import { COLLAPSIBLE_PANEL, TRANSITION_FAST } from "@/lib/motion";
import { computeVendorMatch } from "@/lib/vendorMatch";
import { cn } from "@/lib/utils";

type Modal = "rfq" | "add_vendors" | "offer" | "select";

function amount(currency: string, value: string) {
  return `${currency} ${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function RequisitionWorkspacePage() {
  const { requisitionId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const workspace = useQuery(procurementWorkspaceQuery(requisitionId));
  const [modal, setModal] = useState<Modal>();
  const [vendorIds, setVendorIds] = useState<string[]>([]);
  const [vendorSearch, setVendorSearch] = useState("");
  const [vendorId, setVendorId] = useState("");
  const [offerId, setOfferId] = useState("");
  const [equivalence, setEquivalence] = useState<Record<string, Equivalence>>(
    {},
  );
  const [selectedBrands, setSelectedBrands] = useState<Record<string, string>>(
    {},
  );
  const [customBrands, setCustomBrands] = useState<Record<string, string>>({});
  const [priceInquiryOpen, setPriceInquiryOpen] = useState(false);
  const [comparisonInquiryId, setComparisonInquiryId] = useState<string | null>(
    null,
  );
  const [generatePoOpen, setGeneratePoOpen] = useState(false);
  const [selectionMode, setSelectionMode] = useState<"single" | "split">(
    "single",
  );
  const [splitAwardsMap, setSplitAwardsMap] = useState<
    Record<string, { offerId: string; offerLineId: string; reason: string }>
  >({});
  const [expandedOffers, setExpandedOffers] = useState<Record<string, boolean>>(
    {},
  );
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
  const [copyVendorId, setCopyVendorId] = useState<string>("__none__");
  const [copiedFormat, setCopiedFormat] = useState<"whatsapp" | "email" | null>(
    null,
  );
  const [offerValidUntil, setOfferValidUntil] = useState("");
  const [deviationNotesMap, setDeviationNotesMap] = useState<
    Record<string, string>
  >({});

  const latestInquiryId = workspace.data?.priceInquiries?.[0]?.id ?? "";
  const latestInquiryQuery = useQuery({
    ...priceInquiryDetailQuery(latestInquiryId),
    enabled: Boolean(latestInquiryId),
  });

  const createSplitPosMutation = useMutation({
    mutationFn: async (vendorIdToOrder?: string) => {
      if (!requisitionId) throw new Error("Requisition ID missing");
      return createPurchaseOrdersFromAwards({
        requisitionId,
        vendorId: vendorIdToOrder,
      });
    },
    onSuccess: async (pos) => {
      await invalidate();
      if (pos.length === 1) {
        toast.success(
          `Purchase Order ${pos[0]!.poNumber} created for ${pos[0]!.vendorName}.`,
        );
        navigate(`/procurement/purchase-orders/${pos[0]!.id}`);
      } else {
        toast.success(
          `Generated ${pos.length} Purchase Orders across awarded vendors.`,
        );
      }
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error));
    },
  });

  const createPoMutation = useMutation({
    mutationFn: async (form: FormData) => {
      if (!requisitionId) throw new Error("Requisition ID missing");
      return createPurchaseOrderFromRequisition({
        requisitionId,
        title: String(form.get("title") || "").trim() || undefined,
        paymentTerms:
          String(form.get("paymentTerms") || "").trim() || undefined,
        deliveryTerms:
          String(form.get("deliveryTerms") || "").trim() || undefined,
        deliveryLocation:
          String(form.get("deliveryLocation") || "").trim() || undefined,
        deliveryDueDate:
          String(form.get("deliveryDueDate") || "").trim() || undefined,
        billingAddress:
          String(form.get("billingAddress") || "").trim() || undefined,
        shippingAddress:
          String(form.get("shippingAddress") || "").trim() || undefined,
        notes: String(form.get("notes") || "").trim() || undefined,
      });
    },
    onSuccess: (po) => {
      toast.success(`Purchase Order ${po.poNumber} created.`);
      navigate(`/procurement/purchase-orders/${po.id}`);
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error));
    },
  });

  const approveRequisitionMutation = useMutation({
    mutationFn: async () => {
      if (!requisitionId) throw new Error("Requisition ID missing");
      return approveProcurementRequisition(requisitionId);
    },
    onSuccess: async () => {
      await invalidate();
      toast.success("Site consumable requisition approved and opened for RFQ.");
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error));
    },
  });

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["procurement", "requisitions", requisitionId],
      }),
      queryClient.invalidateQueries({
        queryKey: ["procurement", "requisitions"],
      }),
      queryClient.invalidateQueries({ queryKey: ["notifications"] }),
    ]);
  };

  const close = () => {
    setModal(undefined);
    setVendorIds([]);
    setVendorSearch("");
    setVendorId("");
    setOfferId("");
    setEquivalence({});
    setSelectedBrands({});
    setCustomBrands({});
    setOfferValidUntil("");
    setDeviationNotesMap({});
  };

  const action = useMutation({
    mutationFn: async (form: FormData) => {
      if (!requisitionId || !workspace.data || !modal)
        throw new Error("Procurement action unavailable.");
      const data = workspace.data;
      if (modal === "rfq")
        return createProcurementRfq(requisitionId, {
          vendorIds,
          responseDueDate: String(form.get("responseDueDate")),
          commercialTerms: String(form.get("commercialTerms")),
          expectedVersion: data.requisition.rowVersion,
        });
      if (modal === "add_vendors") {
        if (!data.rfq) throw new Error("RFQ unavailable.");
        return addRfqVendors(data.rfq.id, {
          vendorIds,
          expectedVersion: data.rfq.rowVersion,
        });
      }
      if (modal === "offer")
        return recordVendorOffer(requisitionId, {
          vendorId,
          vendorReference: String(form.get("vendorReference")),
          currency: String(form.get("currency")),
          taxBasis: String(form.get("taxBasis")),
          freightAmount: String(form.get("freightAmount")),
          leadTimeDays: form.get("leadTimeDays")
            ? Number(form.get("leadTimeDays"))
            : undefined,
          paymentTerms: String(form.get("paymentTerms")),
          warranty: String(form.get("warranty")),
          validUntil: String(form.get("validUntil") ?? "") || undefined,
          lines: data.rfqLines.map((line) => {
            const rawBrand = form.get(`brand:${line.id}`);
            const brandOffered =
              selectedBrands[line.id] === "__other__"
                ? String(
                    customBrands[line.id] ||
                      form.get(`customBrand:${line.id}`) ||
                      "",
                  ).trim()
                : String(
                    rawBrand ||
                      selectedBrands[line.id] ||
                      (line.eligibleBrands?.[0]?.name ?? ""),
                  ).trim();
            return {
              rfqLineId: line.id,
              unitRate: String(form.get(`rate:${line.id}`)),
              brandOffered,
              specificationOffered: String(
                form.get(`specification:${line.id}`),
              ),
              equivalence: equivalence[line.id] ?? "unknown",
              deviationNotes:
                String(form.get(`deviation:${line.id}`) ?? "").trim() ||
                undefined,
            };
          }),
        });
      if (!data.comparison) throw new Error("Comparison unavailable.");
      if (selectionMode === "split") {
        const awards = data.rfqLines.map((rfqLine) => {
          const picked = splitAwardsMap[rfqLine.id];
          if (!picked?.offerId || !picked?.offerLineId) {
            throw new Error(
              `Choose a winning vendor for line #${rfqLine.lineNumber}.`,
            );
          }
          return {
            rfqLineId: rfqLine.id,
            winningOfferId: picked.offerId,
            winningOfferLineId: picked.offerLineId,
            selectionReason: picked.reason?.trim() || undefined,
          };
        });
        return selectSplitAwards(requisitionId, {
          awards,
          selectionReason:
            String(form.get("selectionReason") ?? "").trim() || undefined,
          singleSourceExceptionReason:
            String(form.get("singleSourceExceptionReason") ?? "").trim() ||
            undefined,
          expectedVersion: data.comparison.rowVersion,
        });
      }
      return selectVendorOffer(requisitionId, {
        offerId,
        selectionReason: String(form.get("selectionReason")),
        singleSourceExceptionReason:
          String(form.get("singleSourceExceptionReason") ?? "").trim() ||
          undefined,
        expectedVersion: data.comparison.rowVersion,
      });
    },
    async onSuccess() {
      const message =
        modal === "rfq"
          ? "Internal RFQ workspace created."
          : modal === "add_vendors"
            ? "Vendors added to RFQ."
            : modal === "offer"
              ? "Vendor offer recorded."
              : "Supplier selected with an audit trail.";
      await invalidate();
      close();
      toast.success(message);
    },
    onError(error) {
      toast.error(getApiErrorMessage(error));
    },
  });

  if (workspace.isPending)
    return (
      <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-36" />
        <Skeleton className="h-96" />
      </main>
    );

  if (workspace.isError)
    return (
      <main className="mx-auto max-w-4xl p-6">
        <Button asChild variant="ghost" size="sm" className="h-8 text-xs">
          <Link to="/procurement/requisitions">
            <ArrowLeft className="mr-1.5 size-3.5" />
            Requisitions
          </Link>
        </Button>
        <Alert className="mt-6" variant="destructive">
          <AlertTitle>Requisition unavailable</AlertTitle>
          <AlertDescription className="text-xs">
            {getApiErrorMessage(
              workspace.error,
              "This requisition is unavailable or outside your assignment.",
            )}
          </AlertDescription>
        </Alert>
      </main>
    );

  const data = workspace.data;
  const {
    requisition,
    lines,
    rfq,
    offers,
    comparison,
    selection,
    lineAwards,
    capabilities,
  } = data;

  const selectedOffer = offers.find(
    (offer) => offer.id === selection?.selectedOfferId,
  );
  const lowestTotalOffer =
    offers.length > 0
      ? offers.reduce(
          (min, o) => (Number(o.total) < Number(min.total) ? o : min),
          offers[0]!,
        )
      : undefined;
  const defaultExpandedOfferId =
    selection?.selectedOfferId ?? lowestTotalOffer?.id;

  const hasPo =
    (data.generatedPurchaseOrders?.length ?? 0) > 0 ||
    (lineAwards?.some((a) => Boolean(a.generatedPoId)) ?? false);
  const hasSelection = Boolean(selection) || (lineAwards?.length ?? 0) > 0;
  const hasOffers = offers.length > 0;
  const hasRfq = Boolean(rfq);

  const stageSteps = [
    {
      key: "open",
      label: "Open",
      status: hasRfq || hasOffers || hasSelection || hasPo ? "done" : "active",
    },
    {
      key: "rfq",
      label: "RFQ",
      status:
        hasOffers || hasSelection || hasPo
          ? "done"
          : hasRfq
            ? "active"
            : "pending",
    },
    {
      key: "offers",
      label: "Offers",
      status: hasSelection || hasPo ? "done" : hasOffers ? "active" : "pending",
    },
    {
      key: "selected",
      label: "Selected",
      status: hasPo ? "done" : hasSelection ? "active" : "pending",
    },
    {
      key: "po",
      label: "PO Generated",
      status: hasPo ? "done" : "pending",
    },
  ] as const;

  const canSelect =
    capabilities.canSelect &&
    comparison?.status === "open" &&
    offers.length > 0;

  const openOffer = () => {
    setVendorId(
      data.invitedVendors.find(
        (vendor) => !offers.some((offer) => offer.vendorId === vendor.id),
      )?.id ?? "",
    );
    setEquivalence(
      Object.fromEntries(data.rfqLines.map((line) => [line.id, "equivalent"])),
    );
    setModal("offer");
  };

  return (
    <main className="mx-auto w-full max-w-[1800px] p-4 sm:p-6 lg:p-8">
      <Button asChild className="-ml-2 h-8 text-xs" variant="ghost" size="sm">
        <Link to="/procurement/requisitions">
          <ArrowLeft className="mr-1.5 size-3.5" />
          Requisitions
        </Link>
      </Button>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              {requisition.projectNumber ?? "Store Stock"} ·{" "}
              {requisition.quotationNumber
                ? "Accepted Quotation demand"
                : "Approved demand"}
            </p>
              {requisition.requestCategory === "site_consumable" && (
              <Badge
                variant="outline"
                className="border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300"
              >
                Site Consumable
              </Badge>
            )}
            {requisition.quotationNumber && (
              <Badge
                variant="outline"
                className="border-emerald-500/30 bg-emerald-500/10 font-mono text-[11px] text-emerald-700 dark:text-emerald-400"
              >
                {requisition.quotationNumber} Rev{" "}
                {requisition.quotationRevisionNumber ?? 1}
              </Badge>
            )}
          </div>
          <h1 className="mt-1.5 font-mono text-2xl font-semibold tracking-tight sm:text-3xl">
            {requisition.requisitionNumber}
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {requisition.title} ·{" "}
            {requisition.projectTitle ?? "Store Replenishment"}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {requisition.status === "pending_approval" && (
            <Button
              size="sm"
              className="h-8 text-xs"
              disabled={approveRequisitionMutation.isPending}
              onClick={() => approveRequisitionMutation.mutate()}
            >
              <CheckCircle2 className="mr-1.5 size-3.5" />
              {approveRequisitionMutation.isPending
                ? "Approving…"
                : "Approve Site Consumable"}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => setPriceInquiryOpen(true)}
          >
            <MessageSquare className="mr-1.5 size-3.5" />
            Inquire Vendor Prices
          </Button>
          {capabilities.canManageRfq && !rfq && requisition.status === "open" && (
            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => setModal("rfq")}
            >
              <Send className="mr-1.5 size-3.5" />
              Create RFQ
            </Button>
          )}
          {capabilities.canRecordOffer &&
            rfq?.status === "open" &&
            data.invitedVendors.some(
              (vendor) => !offers.some((offer) => offer.vendorId === vendor.id),
            ) && (
              <Button size="sm" className="h-8 text-xs" onClick={openOffer}>
                <Plus className="mr-1.5 size-3.5" />
                Record offer
              </Button>
            )}
          {canSelect && (
            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => {
                setSelectionMode("single");
                setOfferId(offers[0]!.id);
                const defaults: Record<
                  string,
                  { offerId: string; offerLineId: string; reason: string }
                > = {};
                data.rfqLines.forEach((rl) => {
                  const candidateOffer = offers.find((o) =>
                    o.lines.some((l) => l.rfqLineId === rl.id),
                  );
                  const candidateLine = candidateOffer?.lines.find(
                    (l) => l.rfqLineId === rl.id,
                  );
                  if (candidateOffer && candidateLine) {
                    defaults[rl.id] = {
                      offerId: candidateOffer.id,
                      offerLineId: candidateLine.id,
                      reason: "",
                    };
                  }
                });
                setSplitAwardsMap(defaults);
                setModal("select");
              }}
            >
              <CheckCircle2 className="mr-1.5 size-3.5" />
              Select supplier
            </Button>
          )}
        </div>
      </div>

      {/* Sourcing Stage Stepper */}
      <div className="mt-5 flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3">
        {stageSteps.map((step, index) => (
          <div key={step.key} className="flex items-center gap-2">
            <div
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors duration-200",
                step.status === "done" &&
                  "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                step.status === "active" &&
                  "border-primary/40 bg-primary/10 text-primary",
                step.status === "pending" &&
                  "border-border bg-muted/40 text-muted-foreground",
              )}
            >
              <span className="font-mono text-[11px] tabular-nums">
                {index + 1}
              </span>
              <span>{step.label}</span>
            </div>
            {index < stageSteps.length - 1 && (
              <div
                className={cn(
                  "h-px w-4 transition-colors duration-200 sm:w-8",
                  step.status === "done" ? "bg-emerald-500/40" : "bg-border",
                )}
              />
            )}
          </div>
        ))}
      </div>

      {/* KPI Strip */}
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric
          label="State"
          value={<StatusBadge status={requisition.status} />}
        />
        <Metric
          label="Required by"
          value={
            <span className="font-mono text-sm tabular-nums">
              {new Date(
                `${requisition.requiredBy}T00:00:00`,
              ).toLocaleDateString()}
            </span>
          }
        />
        <Metric label="Assigned buyer" value={requisition.buyerName} />
        <Metric
          label="Purchase manager"
          value={requisition.purchaseManagerName}
        />
      </div>

      {requisition.requestCategory === "site_consumable" && (
        <Alert className="mt-5">
          <CircleAlert className="size-4" />
          <AlertTitle className="text-xs font-semibold">
            Site Consumable Request{requisition.status === "pending_approval" ? " — Pending Approval" : ""}
          </AlertTitle>
          <AlertDescription className="mt-1 space-y-1 text-xs">
            {requisition.reason && (
              <p>
                <strong>Reason:</strong> {requisition.reason}
              </p>
            )}
            {requisition.nonConsumableExceptionReason && (
              <p>
                <strong>Non-Consumable Exception Reason:</strong>{" "}
                {requisition.nonConsumableExceptionReason}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}

      <Alert className="mt-5">
        <CircleAlert className="size-4" />
        <AlertTitle className="text-xs font-semibold">
          Controlled sourcing workspace
        </AlertTitle>
        <AlertDescription className="text-xs">
          Record internal RFQs, import WhatsApp price inquiry responses, and
          award whole offers or line-level splits. Technical substitution
          reviews on alternative makes are advisory and do not block supplier
          selection.
        </AlertDescription>
      </Alert>

      {data.priceInquiries && data.priceInquiries.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-4 py-2.5 text-xs">
          <span className="font-semibold text-foreground">
            Linked Price Inquiries:
          </span>
          {data.priceInquiries.map((inq) => (
            <Button
              key={inq.id}
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 text-xs"
              onClick={() => setComparisonInquiryId(inq.id)}
            >
              <MessageSquare className="size-3.5" />
              <span className="font-mono">{inq.inquiryCode}</span>
              <span>— {inq.title}</span>
            </Button>
          ))}
        </div>
      )}

      {/* Main Content + Sticky Sidebar */}
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    {requisition.quotationNumber
                      ? "Accepted Quotation Demand"
                      : "Approved Demand"}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Exact customer-approved item, make/brand, and requested
                    quantity snapshots.
                  </CardDescription>
                </div>
                {requisition.quotationNumber && (
                  <Badge variant="outline" className="font-mono text-xs">
                    {requisition.quotationNumber} · Rev{" "}
                    {requisition.quotationRevisionNumber ?? 1}
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {lines.length > 0 && (() => {
                const selectedSet = new Set(selectedLineIds);
                const effectiveLines =
                  selectedSet.size > 0
                    ? lines.filter((l) => selectedSet.has(l.id))
                    : lines;
                const uniqueCategories = Array.from(
                  new Map(
                    lines
                      .filter((l) => l.categoryId && l.categoryName)
                      .map((l) => [l.categoryId!, l.categoryName!]),
                  ).entries(),
                );
                const vendorPool =
                  data.invitedVendors.length > 0
                    ? data.invitedVendors
                    : data.activeVendors;
                const selectedVendorInvitation =
                  copyVendorId !== "__none__"
                    ? latestInquiryQuery.data?.invitations.find(
                        (inv) => inv.vendor.id === copyVendorId,
                      )
                    : undefined;
                const submissionUrl = selectedVendorInvitation?.invitation.token
                  ? `${window.location.origin}/vendor-price/${selectedVendorInvitation.invitation.token}`
                  : null;

                const handleCopyInquiry = async (format: "whatsapp" | "email") => {
                  const itemsPayload = effectiveLines.map((l) => {
                    const matchingRfqLine = data.rfqLines?.find(
                      (rl) => rl.requisitionLineId === l.id || rl.itemId === l.itemId,
                    );
                    return {
                      itemId: l.itemId,
                      itemName: l.itemNameSnapshot,
                      itemCode: l.itemCodeSnapshot || undefined,
                      unit: l.unitSymbolSnapshot,
                      quantity: l.quantity,
                      specification: l.specificationSnapshot || undefined,
                      brandOffered: l.brandNameSnapshot || undefined,
                      eligibleBrands: matchingRfqLine?.eligibleBrands,
                    };
                  });
                  const messageInput = {
                    companyName: latestInquiryQuery.data?.inquiry.companyName,
                    inquiryCode: rfq?.rfqNumber ?? requisition.requisitionNumber,
                    requiredByDate: rfq?.responseDueDate ?? requisition.requiredBy,
                    deliveryCity: requisition.deliveryLocation,
                    items: itemsPayload,
                    submissionUrl,
                  };
                  const text =
                    format === "whatsapp"
                      ? buildRfqInquiryMessage(messageInput)
                      : buildRfqEmailMessage(messageInput);
                  const ok = await copyTextWithFallback(text);
                  if (ok) {
                    setCopiedFormat(format);
                    toast.success(
                      `${format === "whatsapp" ? "WhatsApp" : "Email"} inquiry copied (${effectiveLines.length} item${effectiveLines.length === 1 ? "" : "s"})!`,
                    );
                    setTimeout(() => setCopiedFormat(null), 2500);
                  } else {
                    toast.error("Could not copy inquiry message.");
                  }
                };

                return (
                  <div className="mb-4 space-y-2 rounded-lg border bg-muted/20 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary" className="font-mono text-xs tabular-nums">
                          {selectedSet.size > 0
                            ? `${selectedSet.size} of ${lines.length} items selected`
                            : `All ${lines.length} items`}
                        </Badge>
                        {selectedSet.size > 0 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => setSelectedLineIds([])}
                          >
                            Clear selection
                          </Button>
                        )}
                        {uniqueCategories.length > 1 && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[11px] text-muted-foreground">
                              By category:
                            </span>
                            {uniqueCategories.map(([catId, catName]) => {
                              const catLineIds = lines
                                .filter((l) => l.categoryId === catId)
                                .map((l) => l.id);
                              const allCatSelected =
                                catLineIds.length > 0 &&
                                catLineIds.every((id) => selectedSet.has(id));
                              return (
                                <Button
                                  key={catId}
                                  type="button"
                                  size="sm"
                                  variant={allCatSelected ? "default" : "outline"}
                                  className="h-6 px-2 text-[11px]"
                                  onClick={() => {
                                    setSelectedLineIds((prev) => {
                                      const next = new Set(prev);
                                      if (allCatSelected) {
                                        catLineIds.forEach((id) => next.delete(id));
                                      } else {
                                        catLineIds.forEach((id) => next.add(id));
                                      }
                                      return Array.from(next);
                                    });
                                  }}
                                >
                                  {catName} ({catLineIds.length})
                                </Button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {vendorPool.length > 0 && (
                          <div className="w-52">
                            <SearchableSelect
                              value={copyVendorId}
                              onValueChange={setCopyVendorId}
                              placeholder="Target Vendor (optional)"
                              searchPlaceholder="Search vendor…"
                              options={[
                                { value: "__none__", label: "No specific vendor" },
                                ...vendorPool.map((v) => ({
                                  value: v.id,
                                  label: v.name,
                                })),
                              ]}
                            />
                          </div>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 border-emerald-500/40 text-xs text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950"
                          onClick={() => void handleCopyInquiry("whatsapp")}
                        >
                          {copiedFormat === "whatsapp" ? (
                            <>
                              <Check className="size-3.5" />
                              Copied!
                            </>
                          ) : (
                            <>
                              <Copy className="size-3.5" />
                              Copy WhatsApp Message
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 text-xs"
                          onClick={() => void handleCopyInquiry("email")}
                        >
                          {copiedFormat === "email" ? (
                            <>
                              <Check className="size-3.5" />
                              Copied!
                            </>
                          ) : (
                            <>
                              <Mail className="size-3.5" />
                              Copy Email Text
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="w-10 text-xs">
                        <Checkbox
                          aria-label="Select all items"
                          checked={
                            lines.length > 0 &&
                            selectedLineIds.length === lines.length
                          }
                          onCheckedChange={(checked) =>
                            setSelectedLineIds(
                              checked === true ? lines.map((l) => l.id) : [],
                            )
                          }
                        />
                      </TableHead>
                      <TableHead className="w-12 text-xs">#</TableHead>
                      <TableHead className="text-xs">
                        Item / Approved Make &amp; specification
                      </TableHead>
                      <TableHead className="whitespace-nowrap text-right text-xs">
                        Quantity
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.map((line) => (
                      <TableRow
                        key={line.id}
                        className="align-top transition-colors duration-150 hover:bg-muted/40"
                      >
                        <TableCell className="py-2.5">
                          <Checkbox
                            aria-label={`Select ${line.itemNameSnapshot}`}
                            checked={selectedLineIds.includes(line.id)}
                            onCheckedChange={(checked) =>
                              setSelectedLineIds((prev) =>
                                checked === true
                                  ? [...prev, line.id]
                                  : prev.filter((id) => id !== line.id),
                              )
                            }
                          />
                        </TableCell>
                        <TableCell className="py-2.5 font-mono text-xs tabular-nums">
                          {line.lineNumber}
                        </TableCell>
                        <TableCell className="max-w-[420px] py-2.5 whitespace-normal">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[11px] font-semibold text-foreground/80">
                              {line.itemCodeSnapshot}
                            </span>
                            <span className="text-xs font-medium text-foreground">
                              {line.itemNameSnapshot}
                            </span>
                          </div>
                          {(line.brandNameSnapshot ||
                            line.modelSkuSnapshot) && (
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              <Badge
                                variant="outline"
                                className="h-5 gap-1 border-primary/25 bg-primary/5 px-1.5 text-[10px] font-medium text-primary"
                              >
                                <Lock className="size-2.5" />
                                {line.brandNameSnapshot || "Unbranded"}
                                {line.modelSkuSnapshot
                                  ? ` · ${line.modelSkuSnapshot}`
                                  : ""}
                              </Badge>
                            </div>
                          )}
                          {line.specificationSnapshot && (
                            <ExpandableSpec text={line.specificationSnapshot} />
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap py-2.5 text-right font-mono text-xs font-medium tabular-nums">
                          <div>
                            {line.quantity}{" "}
                            <span className="text-[10px] font-normal text-muted-foreground">
                              {line.unitSymbolSnapshot}
                            </span>
                          </div>
                          {Number(line.storeReplenishmentQty ?? 0) > 0 && (
                            <div className="mt-0.5 text-[10px] font-normal text-muted-foreground">
                              Proj: {line.projectAllocationQty} · Store:{" "}
                              {line.storeReplenishmentQty}
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {rfq ? (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <CardTitle className="font-mono text-base">
                        {rfq.rfqNumber}
                      </CardTitle>
                      <StatusBadge status={rfq.status} />
                    </div>
                    <CardDescription className="mt-1 text-xs">
                      Responses due{" "}
                      <span className="font-mono tabular-nums">
                        {new Date(
                          `${rfq.responseDueDate}T00:00:00`,
                        ).toLocaleDateString()}
                      </span>
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-xs">
                      {data.invitedVendors.length} invited
                    </Badge>
                    {capabilities.canManageRfq && rfq.status === "open" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          setVendorIds([]);
                          setVendorSearch("");
                          setModal("add_vendors");
                        }}
                      >
                        <Plus className="mr-1 size-3.5" />
                        Add Vendor
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">
                    Invited vendors
                  </p>
                  <p className="mt-1 text-xs sm:text-sm">
                    {data.invitedVendors
                      .map((vendor) => `${vendor.name} (${vendor.code})`)
                      .join(", ")}
                  </p>
                </div>
                <TextBlock
                  label="Internal commercial terms"
                  value={rfq.commercialTerms}
                />
                <p className="text-xs text-muted-foreground">
                  External delivery: not configured or claimed.
                </p>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-dashed">
              <CardContent className="py-12 text-center text-xs text-muted-foreground">
                <Send className="mx-auto mb-2.5 size-6 opacity-40" />
                The assigned buyer has not created the internal RFQ.
              </CardContent>
            </Card>
          )}

          {rfq && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Commercial comparison
                </CardTitle>
                <CardDescription className="text-xs">
                  {offers.length} submitted offer
                  {offers.length === 1 ? "" : "s"}. Two distinct offers are the
                  default; a purchase-manager exception is required below two.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {offers.length === 0 ? (
                  <div className="py-10 text-center text-xs text-muted-foreground">
                    No vendor offers recorded.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {offers.map((offer) => {
                      const technicalLines = offer.lines.filter(
                        (line) => line.equivalence !== "equivalent",
                      );
                      const isSelected =
                        selection?.selectedOfferId === offer.id;
                      const isLowest = lowestTotalOffer?.id === offer.id;
                      const isExpanded =
                        expandedOffers[offer.id] ??
                        offer.id === defaultExpandedOfferId;

                      return (
                        <div
                          className={cn(
                            "rounded-xl border transition-colors duration-150",
                            isSelected
                              ? "border-primary bg-primary/5"
                              : "bg-card",
                          )}
                          key={offer.id}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedOffers((prev) => ({
                                ...prev,
                                [offer.id]: !isExpanded,
                              }))
                            }
                            aria-expanded={isExpanded}
                            className="flex w-full flex-wrap items-start justify-between gap-3 p-4 text-left transition-colors duration-150 hover:bg-muted/30"
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-sm font-semibold">
                                  {offer.vendorName}
                                </h3>
                                <Badge
                                  variant="outline"
                                  className="font-mono text-[11px]"
                                >
                                  {offer.vendorReference}
                                </Badge>
                                {isSelected && <Badge>Selected</Badge>}
                                {!isSelected &&
                                  isLowest &&
                                  offers.length > 1 && (
                                    <Badge
                                      variant="outline"
                                      className="border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-700 dark:text-emerald-400"
                                    >
                                      Lowest total
                                    </Badge>
                                  )}
                                {technicalLines.length > 0 && (
                                  <Badge
                                    variant="outline"
                                    className="text-[11px]"
                                  >
                                    Alternative offered
                                  </Badge>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-muted-foreground">
                                <span className="font-mono">
                                  {offer.vendorCode}
                                </span>{" "}
                                · recorded{" "}
                                <span className="font-mono tabular-nums">
                                  {new Date(offer.submittedAt).toLocaleString()}
                                </span>
                              </p>
                            </div>
                            <div className="flex items-center gap-3">
                              <p className="font-mono text-base font-semibold tabular-nums sm:text-lg">
                                {amount(offer.currency, offer.total)}
                              </p>
                              <ChevronDown
                                className={cn(
                                  "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                                  isExpanded && "rotate-180",
                                )}
                              />
                            </div>
                          </button>

                          <AnimatePresence initial={false}>
                            {isExpanded && (
                              <motion.div
                                {...COLLAPSIBLE_PANEL}
                                className="overflow-hidden"
                              >
                                <div className="border-t px-4 pb-4 pt-4">
                                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                                    <SmallMetric
                                      label="Subtotal"
                                      value={amount(
                                        offer.currency,
                                        offer.subtotal,
                                      )}
                                    />
                                    <SmallMetric
                                      label="Freight"
                                      value={amount(
                                        offer.currency,
                                        offer.freightAmount,
                                      )}
                                    />
                                    <SmallMetric
                                      label="Lead time"
                                      value={
                                        offer.leadTimeDays === null
                                          ? "Not stated"
                                          : `${offer.leadTimeDays} days`
                                      }
                                    />
                                    <SmallMetric
                                      label="Validity"
                                      value={
                                        offer.validUntil
                                          ? new Date(
                                              `${offer.validUntil}T00:00:00`,
                                            ).toLocaleDateString()
                                          : "Not stated"
                                      }
                                    />
                                  </div>
                                  <div className="mt-4 grid gap-3 md:grid-cols-3">
                                    <TextBlock
                                      label="Tax basis"
                                      value={offer.taxBasis}
                                    />
                                    <TextBlock
                                      label="Payment"
                                      value={offer.paymentTerms}
                                    />
                                    <TextBlock
                                      label="Warranty"
                                      value={offer.warranty}
                                    />
                                  </div>
                                  <div className="mt-4 overflow-x-auto rounded-lg border">
                                    <Table>
                                      <TableHeader className="bg-muted/40">
                                        <TableRow>
                                          <TableHead className="w-10 text-xs">
                                            #
                                          </TableHead>
                                          <TableHead className="text-xs">
                                            Make / specification
                                          </TableHead>
                                          <TableHead className="text-xs">
                                            Technical Compliance
                                          </TableHead>
                                          <TableHead className="whitespace-nowrap text-right text-xs">
                                            Rate
                                          </TableHead>
                                          <TableHead className="whitespace-nowrap text-right text-xs">
                                            Line total
                                          </TableHead>
                                        </TableRow>
                                      </TableHeader>
                                      <TableBody>
                                        {offer.lines.map((line) => (
                                          <TableRow
                                            key={line.id}
                                            className="align-top transition-colors duration-150 hover:bg-muted/40"
                                          >
                                            <TableCell className="py-2.5 font-mono text-xs tabular-nums">
                                              {line.lineNumber}
                                            </TableCell>
                                            <TableCell className="max-w-[320px] py-2.5 whitespace-normal">
                                              <p className="text-xs font-medium text-foreground">
                                                {line.brandOffered}
                                              </p>
                                              {line.specificationOffered && (
                                                <ExpandableSpec
                                                  text={
                                                    line.specificationOffered
                                                  }
                                                />
                                              )}
                                            </TableCell>
                                            <TableCell className="py-2.5">
                                              <div className="flex flex-wrap gap-1">
                                                <StatusBadge
                                                  status={line.equivalence}
                                                />
                                                {line.substitutionReview && (
                                                  <StatusBadge
                                                    status={
                                                      line.substitutionReview
                                                        .decision
                                                    }
                                                  />
                                                )}
                                              </div>
                                              {line.deviationNotes && (
                                                <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                                                  {line.deviationNotes}
                                                </p>
                                              )}
                                              {line.substitutionReview && (
                                                <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                                                  {
                                                    line.substitutionReview
                                                      .reviewedByName
                                                  }
                                                  :{" "}
                                                  {
                                                    line.substitutionReview
                                                      .reason
                                                  }
                                                </p>
                                              )}
                                            </TableCell>
                                            <TableCell className="whitespace-nowrap py-2.5 text-right font-mono text-xs tabular-nums">
                                              {amount(
                                                offer.currency,
                                                line.unitRate,
                                              )}
                                            </TableCell>
                                            <TableCell className="whitespace-nowrap py-2.5 text-right font-mono text-xs font-medium tabular-nums">
                                              {amount(
                                                offer.currency,
                                                line.lineTotal,
                                              )}
                                            </TableCell>
                                          </TableRow>
                                        ))}
                                      </TableBody>
                                    </Table>
                                  </div>
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </section>

        <aside className="space-y-4 self-start xl:sticky xl:top-20">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Delivery</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-xs sm:text-sm">
                {requisition.deliveryLocation}
              </p>
              <p className="mt-3 text-xs text-muted-foreground">
                {requisition.notes || "No internal notes."}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">
                Selection decision
              </CardTitle>
            </CardHeader>
            <CardContent>
              {lineAwards && lineAwards.length > 0 ? (
                (() => {
                  const vendorGroups = Array.from(
                    lineAwards
                      .reduce(
                        (acc, award) => {
                          const existing = acc.get(award.winningVendorId);
                          if (existing) {
                            existing.awards.push(award);
                          } else {
                            acc.set(award.winningVendorId, {
                              vendorId: award.winningVendorId,
                              vendorName: award.vendorName,
                              vendorCode: award.vendorCode,
                              generatedPoId: award.generatedPoId,
                              poNumber: award.poNumber,
                              awards: [award],
                            });
                          }
                          return acc;
                        },
                        new Map<
                          string,
                          {
                            vendorId: string;
                            vendorName: string;
                            vendorCode: string;
                            generatedPoId: string | null;
                            poNumber: string | null;
                            awards: typeof lineAwards;
                          }
                        >(),
                      )
                      .values(),
                  );
                  const pendingVendors = vendorGroups.filter(
                    (g) => !g.generatedPoId,
                  );

                  return (
                    <div className="space-y-3">
                      <Badge>
                        {vendorGroups.length > 1
                          ? `Split Award (${vendorGroups.length} Vendors)`
                          : "Line Award Selected"}
                      </Badge>
                      {selection?.selectionReason && (
                        <TextBlock
                          label="Reason"
                          value={selection.selectionReason}
                        />
                      )}
                      {selection?.singleSourceExceptionReason && (
                        <TextBlock
                          label="Single-source exception"
                          value={selection.singleSourceExceptionReason}
                        />
                      )}
                      <div className="space-y-2 pt-1">
                        {vendorGroups.map((group) => (
                          <div
                            key={group.vendorId}
                            className="space-y-2 rounded-lg border p-2.5 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold">
                                {group.vendorName}
                              </span>
                              <Badge variant="outline" className="text-[10px]">
                                {group.awards.length} line
                                {group.awards.length === 1 ? "" : "s"}
                              </Badge>
                            </div>
                            {group.generatedPoId && group.poNumber ? (
                              <Button
                                asChild
                                size="sm"
                                variant="outline"
                                className="h-8 w-full text-xs"
                              >
                                <Link
                                  to={`/procurement/purchase-orders/${group.generatedPoId}`}
                                >
                                  <FileCheck2 className="mr-1.5 size-3.5" />
                                  Open PO {group.poNumber}
                                </Link>
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                className="h-8 w-full text-xs"
                                disabled={createSplitPosMutation.isPending}
                                onClick={() =>
                                  createSplitPosMutation.mutate(group.vendorId)
                                }
                              >
                                <FileCheck2 className="mr-1.5 size-3.5" />
                                Generate PO for {group.vendorName}
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                      {pendingVendors.length > 1 && (
                        <Button
                          type="button"
                          size="sm"
                          className="h-8 w-full text-xs"
                          disabled={createSplitPosMutation.isPending}
                          onClick={() =>
                            createSplitPosMutation.mutate(undefined)
                          }
                        >
                          <FileCheck2 className="mr-1.5 size-3.5" />
                          {createSplitPosMutation.isPending
                            ? "Generating POs..."
                            : `Generate All ${pendingVendors.length} POs`}
                        </Button>
                      )}
                    </div>
                  );
                })()
              ) : selection && selectedOffer ? (
                <div className="space-y-3">
                  <Badge>Selected</Badge>
                  <p className="text-sm font-semibold">
                    {selectedOffer.vendorName}
                  </p>
                  <TextBlock label="Reason" value={selection.selectionReason} />
                  {selection.singleSourceExceptionReason && (
                    <TextBlock
                      label="Single-source exception"
                      value={selection.singleSourceExceptionReason}
                    />
                  )}
                  {data.generatedPurchaseOrders &&
                  data.generatedPurchaseOrders.length > 0 ? (
                    <div className="space-y-2 pt-2">
                      {data.generatedPurchaseOrders.map((po) => (
                        <Button
                          key={po.id}
                          asChild
                          variant="outline"
                          size="sm"
                          className="h-8 w-full text-xs"
                        >
                          <Link to={`/procurement/purchase-orders/${po.id}`}>
                            <FileCheck2 className="mr-1.5 size-3.5" />
                            Open PO {po.poNumber}
                          </Link>
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <div className="pt-2">
                      <Button
                        size="sm"
                        className="h-8 w-full text-xs"
                        onClick={() => setGeneratePoOpen(true)}
                      >
                        <FileCheck2 className="mr-1.5 size-3.5" />
                        Generate Purchase Order
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No supplier has been selected. Lowest price is not
                  automatically preferred; the manager must record the basis.
                </p>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>

      <ActionDialog
        modal={modal}
        data={data}
        vendorIds={vendorIds}
        setVendorIds={setVendorIds}
        vendorSearch={vendorSearch}
        setVendorSearch={setVendorSearch}
        vendorId={vendorId}
        setVendorId={setVendorId}
        offerId={offerId}
        setOfferId={setOfferId}
        selectionMode={selectionMode}
        setSelectionMode={setSelectionMode}
        splitAwardsMap={splitAwardsMap}
        setSplitAwardsMap={setSplitAwardsMap}
        equivalence={equivalence}
        setEquivalence={setEquivalence}
        offerValidUntil={offerValidUntil}
        setOfferValidUntil={setOfferValidUntil}
        deviationNotesMap={deviationNotesMap}
        setDeviationNotesMap={setDeviationNotesMap}
        selectedBrands={selectedBrands}
        setSelectedBrands={setSelectedBrands}
        customBrands={customBrands}
        setCustomBrands={setCustomBrands}
        busy={action.isPending}
        error={action.isError ? getApiErrorMessage(action.error) : undefined}
        onClose={close}
        onSubmit={(form) => action.mutate(form)}
      />

      <PriceInquirySheet
        open={priceInquiryOpen}
        onOpenChange={setPriceInquiryOpen}
        requisitionId={requisitionId}
        initialItems={lines.map((l) => {
          const matchingRfqLine = data.rfqLines?.find(
            (rl) => rl.requisitionLineId === l.id || rl.itemId === l.itemId,
          );
          return {
            itemId: l.itemId,
            itemName: l.itemNameSnapshot,
            itemCode: l.itemCodeSnapshot || undefined,
            quantity: l.quantity,
            unit: l.unitSymbolSnapshot,
            specification: l.specificationSnapshot || undefined,
            eligibleBrands: matchingRfqLine?.eligibleBrands,
          };
        })}
        defaultTitle={`Price inquiry for ${requisition.requisitionNumber} - ${requisition.title}`}
        onInquiryCreated={(inquiry) => {
          setPriceInquiryOpen(false);
          setComparisonInquiryId(inquiry.id);
        }}
      />

      <PriceComparisonSheet
        inquiryId={comparisonInquiryId}
        open={Boolean(comparisonInquiryId)}
        onOpenChange={(open) => {
          if (!open) setComparisonInquiryId(null);
        }}
        requisitionId={requisitionId}
        rfqStatus={rfq?.status}
        onConverted={invalidate}
      />

      <Dialog open={generatePoOpen} onOpenChange={setGeneratePoOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
          <form
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
            onSubmit={(e) => {
              e.preventDefault();
              createPoMutation.mutate(new FormData(e.currentTarget));
            }}
          >
            <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
              <DialogTitle className="text-base font-semibold">
                Generate Purchase Order
              </DialogTitle>
              <DialogDescription className="text-xs">
                Create an authoritative PO draft from the selected vendor offer
                ({selectedOffer?.vendorName}).
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="space-y-1.5">
                <Label htmlFor="po-title" className="text-xs font-semibold">
                  PO Title
                </Label>
                <Input
                  id="po-title"
                  name="title"
                  className="h-9 text-sm"
                  defaultValue={`PO for ${requisition.title} - ${selectedOffer?.vendorName}`}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="po-payment" className="text-xs font-semibold">
                    Payment Terms
                  </Label>
                  <Input
                    id="po-payment"
                    name="paymentTerms"
                    className="h-9 text-sm"
                    defaultValue={selectedOffer?.paymentTerms ?? "30 days net"}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label
                    htmlFor="po-delivery-terms"
                    className="text-xs font-semibold"
                  >
                    Delivery Terms
                  </Label>
                  <Input
                    id="po-delivery-terms"
                    name="deliveryTerms"
                    className="h-9 text-sm"
                    defaultValue="Ex-works / Site Delivery"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label
                    htmlFor="po-location"
                    className="text-xs font-semibold"
                  >
                    Delivery Location
                  </Label>
                  <Input
                    id="po-location"
                    name="deliveryLocation"
                    className="h-9 text-sm"
                    defaultValue={requisition.deliveryLocation}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label
                    htmlFor="po-due-date"
                    className="text-xs font-semibold"
                  >
                    Delivery Due Date
                  </Label>
                  <Input
                    id="po-due-date"
                    name="deliveryDueDate"
                    type="date"
                    className="h-9 font-mono text-sm tabular-nums"
                    defaultValue={requisition.requiredBy}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="po-shipping" className="text-xs font-semibold">
                  Shipping Address
                </Label>
                <Textarea
                  id="po-shipping"
                  name="shippingAddress"
                  className="text-sm"
                  defaultValue={requisition.deliveryLocation}
                  rows={2}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="po-notes" className="text-xs font-semibold">
                  Notes / Special Instructions
                </Label>
                <Textarea
                  id="po-notes"
                  name="notes"
                  className="text-sm"
                  placeholder="Add any specific instructions for vendor or receiving team"
                  rows={2}
                />
              </div>
            </div>

            <DialogFooter className="shrink-0 border-t bg-card px-6 py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 text-xs"
                onClick={() => setGeneratePoOpen(false)}
                disabled={createPoMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="h-9 text-xs"
                disabled={createPoMutation.isPending}
              >
                {createPoMutation.isPending && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {createPoMutation.isPending
                  ? "Generating..."
                  : "Generate Purchase Order"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}

function ActionDialog({
  modal,
  data,
  vendorIds,
  setVendorIds,
  vendorSearch,
  setVendorSearch,
  vendorId,
  setVendorId,
  offerId,
  setOfferId,
  selectionMode,
  setSelectionMode,
  splitAwardsMap,
  setSplitAwardsMap,
  equivalence,
  setEquivalence,
  offerValidUntil,
  setOfferValidUntil,
  deviationNotesMap,
  setDeviationNotesMap,
  selectedBrands,
  setSelectedBrands,
  customBrands,
  setCustomBrands,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  modal?: Modal;
  data: ProcurementWorkspace;
  vendorIds: string[];
  setVendorIds: (ids: string[]) => void;
  vendorSearch: string;
  setVendorSearch: (q: string) => void;
  vendorId: string;
  setVendorId: (id: string) => void;
  offerId: string;
  setOfferId: (id: string) => void;
  selectionMode: "single" | "split";
  setSelectionMode: (mode: "single" | "split") => void;
  splitAwardsMap: Record<
    string,
    { offerId: string; offerLineId: string; reason: string }
  >;
  setSplitAwardsMap: React.Dispatch<
    React.SetStateAction<
      Record<string, { offerId: string; offerLineId: string; reason: string }>
    >
  >;
  equivalence: Record<string, Equivalence>;
  setEquivalence: React.Dispatch<
    React.SetStateAction<Record<string, Equivalence>>
  >;
  offerValidUntil: string;
  setOfferValidUntil: React.Dispatch<React.SetStateAction<string>>;
  deviationNotesMap: Record<string, string>;
  setDeviationNotesMap: React.Dispatch<
    React.SetStateAction<Record<string, string>>
  >;
  selectedBrands: Record<string, string>;
  setSelectedBrands: React.Dispatch<
    React.SetStateAction<Record<string, string>>
  >;
  customBrands: Record<string, string>;
  setCustomBrands: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (form: FormData) => void;
}) {
  const availableVendors = data.invitedVendors.filter(
    (vendor) => !data.offers.some((offer) => offer.vendorId === vendor.id),
  );
  const [vendorCategoryFilter, setVendorCategoryFilter] = useState("__all__");
  const [vendorBrandFilter, setVendorBrandFilter] = useState("__all__");

  const invitedVendorIdSet = new Set(data.invitedVendors.map((v) => v.id));
  const candidateVendorsForModal =
    modal === "add_vendors"
      ? data.activeVendors.filter((v) => !invitedVendorIdSet.has(v.id))
      : data.activeVendors;

  const availableCategories = Array.from(
    new Map(
      candidateVendorsForModal.flatMap((v) =>
        (v.categories ?? []).map((c) => [c.id, c]),
      ),
    ).values(),
  ).sort((a, b) => a.name.localeCompare(b.name));

  const availableBrands = Array.from(
    new Map(
      candidateVendorsForModal.flatMap((v) =>
        (v.brands ?? []).map((b) => [b.id, b]),
      ),
    ).values(),
  ).sort((a, b) => a.name.localeCompare(b.name));

  const targetCategoryIds = new Set(
    data.lines.map((l) => l.categoryId).filter((id): id is string => Boolean(id)),
  );
  const targetBrandIds = new Set(
    data.rfqLines.flatMap((rl) => rl.eligibleBrands?.map((b) => b.id) ?? []),
  );
  const targetBrandNames = new Set(
    [
      ...data.lines.map((l) => l.brandNameSnapshot?.trim().toLowerCase()),
      ...data.rfqLines.flatMap(
        (rl) => rl.eligibleBrands?.map((b) => b.name.trim().toLowerCase()) ?? [],
      ),
    ].filter((n): n is string => Boolean(n)),
  );

  const filteredActiveVendors = candidateVendorsForModal
    .filter((v) => {
      const q = vendorSearch.trim().toLowerCase();
      if (q) {
        const catText = (v.categories ?? []).map((c) => c.name).join(" ");
        const brandText = (v.brands ?? []).map((b) => b.name).join(" ");
        if (!`${v.name} ${v.code} ${catText} ${brandText}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      if (
        vendorCategoryFilter !== "__all__" &&
        !(v.categories ?? []).some((c) => c.id === vendorCategoryFilter)
      ) {
        return false;
      }
      if (
        vendorBrandFilter !== "__all__" &&
        !(v.brands ?? []).some((b) => b.id === vendorBrandFilter)
      ) {
        return false;
      }
      return true;
    })
    .map((v) => ({
      vendor: v,
      match: computeVendorMatch(v, targetCategoryIds, targetBrandIds, targetBrandNames),
    }))
    .sort((a, b) => {
      if (b.match.score !== a.match.score) return b.match.score - a.match.score;
      return a.vendor.name.localeCompare(b.vendor.name);
    });

  return (
    <Dialog
      open={Boolean(modal)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <form
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit(new FormData(event.currentTarget));
          }}
        >
          <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
            <DialogTitle className="text-base font-semibold">
              {modal === "rfq"
                ? "Create internal RFQ"
                : modal === "add_vendors"
                  ? "Add vendors to RFQ"
                  : modal === "offer"
                    ? "Record submitted vendor offer"
                    : "Select supplier"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {modal === "rfq"
                ? "Choose active vendors and capture internal terms. This action does not send an external message."
                : modal === "add_vendors"
                  ? "Select additional active vendors to invite to this open RFQ."
                  : modal === "offer"
                    ? "Normalize the complete offer across currency, freight, tax basis, lead time, make, specification, payment, and warranty."
                    : "Selection needs an explicit reason. Lowest price is not mandatory."}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {(modal === "rfq" || modal === "add_vendors") && (
              <>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Label className="text-xs font-semibold">
                        {modal === "add_vendors"
                          ? "Select additional active vendors"
                          : "Invite active vendors"}
                      </Label>
                      <Badge
                        variant="secondary"
                        className="h-5 px-1.5 font-mono text-[10px] tabular-nums"
                      >
                        {vendorIds.length} selected
                      </Badge>
                    </div>
                    {candidateVendorsForModal.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {availableCategories.length > 0 && (
                          <div className="w-44">
                            <SearchableSelect
                              value={vendorCategoryFilter}
                              onValueChange={setVendorCategoryFilter}
                              placeholder="All Categories"
                              searchPlaceholder="Filter category…"
                              options={[
                                { value: "__all__", label: "All Categories" },
                                ...availableCategories.map((c) => ({
                                  value: c.id,
                                  label: c.name,
                                })),
                              ]}
                            />
                          </div>
                        )}
                        {availableBrands.length > 0 && (
                          <div className="w-44">
                            <SearchableSelect
                              value={vendorBrandFilter}
                              onValueChange={setVendorBrandFilter}
                              placeholder="All Brands"
                              searchPlaceholder="Filter brand…"
                              options={[
                                { value: "__all__", label: "All Brands" },
                                ...availableBrands.map((b) => ({
                                  value: b.id,
                                  label: b.name,
                                })),
                              ]}
                            />
                          </div>
                        )}
                        {candidateVendorsForModal.length > 6 && (
                          <div className="relative w-full sm:w-52">
                            <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
                            <Input
                              value={vendorSearch}
                              onChange={(e) => setVendorSearch(e.target.value)}
                              placeholder="Search vendors…"
                              className="h-7.5 pl-8 pr-7 text-xs"
                            />
                            {vendorSearch && (
                              <button
                                type="button"
                                aria-label="Clear vendor search"
                                onClick={() => setVendorSearch("")}
                                className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"
                              >
                                <X className="size-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="grid max-h-64 gap-2 overflow-y-auto rounded-lg border p-3 sm:grid-cols-2">
                    {filteredActiveVendors.length === 0 ? (
                      <p className="col-span-2 py-4 text-center text-xs text-muted-foreground">
                        {modal === "add_vendors" && candidateVendorsForModal.length === 0
                          ? "All active vendors have already been invited to this RFQ."
                          : "No vendors match the current filters."}
                      </p>
                    ) : (
                      filteredActiveVendors.map(({ vendor, match }) => (
                        <label
                          className="flex cursor-pointer items-start gap-3 rounded-md p-2 transition-colors hover:bg-muted"
                          key={vendor.id}
                        >
                          <Checkbox
                            className="mt-0.5"
                            checked={vendorIds.includes(vendor.id)}
                            onCheckedChange={(checked) =>
                              setVendorIds(
                                checked === true
                                  ? [...vendorIds, vendor.id]
                                  : vendorIds.filter((id) => id !== vendor.id),
                              )
                            }
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="text-xs">
                              <span className="font-medium">{vendor.name}</span>{" "}
                              <span className="font-mono text-muted-foreground">
                                ({vendor.code})
                              </span>
                            </div>
                            {match.label && (
                              <Badge
                                variant="outline"
                                className="h-auto border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-normal text-emerald-700 dark:text-emerald-400"
                              >
                                {match.label}
                              </Badge>
                            )}
                          </div>
                        </label>
                      ))
                    )}
                  </div>
                </div>
                {modal === "rfq" && (
                  <>
                    <Field
                      label="Response due"
                      name="responseDueDate"
                      type="date"
                      className="font-mono tabular-nums"
                      required
                    />
                    <TextField
                      label="Internal commercial terms"
                      name="commercialTerms"
                      required
                    />
                  </>
                )}
              </>
            )}

            {modal === "offer" && (
              <>
                <SelectField
                  label="Invited vendor"
                  value={vendorId}
                  onChange={setVendorId}
                  items={availableVendors.map((vendor) => ({
                    value: vendor.id,
                    label: `${vendor.name} (${vendor.code})`,
                  }))}
                />
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field
                    label="Vendor reference"
                    name="vendorReference"
                    required
                  />
                  <Field
                    label="Currency"
                    name="currency"
                    required
                    defaultValue="INR"
                    maxLength={3}
                  />
                  <Field
                    label="Freight amount"
                    name="freightAmount"
                    required
                    inputMode="decimal"
                    className="font-mono tabular-nums"
                    defaultValue="0.00"
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Lead time (days)"
                    name="leadTimeDays"
                    type="number"
                    className="font-mono tabular-nums"
                    min={0}
                  />
                  <div className="space-y-1.5">
                    <Field
                      label="Offer / Rate Valid Until"
                      name="validUntil"
                      type="date"
                      value={offerValidUntil}
                      onChange={(e) => setOfferValidUntil(e.target.value)}
                      className="font-mono tabular-nums"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[7, 15, 30].map((days) => {
                        const d = new Date();
                        d.setDate(d.getDate() + days);
                        const iso = d.toISOString().split("T")[0]!;
                        return (
                          <Button
                            key={days}
                            type="button"
                            size="sm"
                            variant={offerValidUntil === iso ? "default" : "outline"}
                            className="h-6 px-2 text-[11px]"
                            onClick={() => setOfferValidUntil(iso)}
                          >
                            +{days} days
                          </Button>
                        );
                      })}
                      <span className="text-[11px] text-muted-foreground">
                        Applies to all quoted items in this offer.
                      </span>
                    </div>
                  </div>
                </div>
                <TextField label="Tax basis" name="taxBasis" required />
                <TextField label="Payment terms" name="paymentTerms" required />
                <TextField label="Warranty" name="warranty" required />
                <div>
                  <Label className="text-xs font-semibold">Offer lines</Label>
                  <div className="mt-2 space-y-4">
                    {data.rfqLines.map((line) => (
                      <Card key={line.id}>
                        <CardHeader className="pb-3">
                          <CardTitle className="text-sm font-semibold">
                            <span className="font-mono">
                              {line.lineNumber}.
                            </span>{" "}
                            {line.itemNameSnapshot}
                          </CardTitle>
                          <div className="text-xs text-muted-foreground">
                            <span className="font-mono tabular-nums">
                              {line.quantity} {line.unitSymbolSnapshot}
                            </span>
                            {line.specificationSnapshot && (
                              <ExpandableSpec
                                text={line.specificationSnapshot}
                              />
                            )}
                          </div>
                        </CardHeader>
                        <CardContent className="grid gap-4 sm:grid-cols-2">
                          <Field
                            label="Unit rate"
                            name={`rate:${line.id}`}
                            inputMode="decimal"
                            className="font-mono tabular-nums"
                            required
                          />
                          {line.eligibleBrands &&
                          line.eligibleBrands.length > 0 ? (
                            <div className="space-y-2">
                              <SelectField
                                label="Brand / make (from catalogue)"
                                value={
                                  selectedBrands[line.id] ??
                                  line.eligibleBrands.find((b) => b.isPreferred)
                                    ?.name ??
                                  line.eligibleBrands[0]?.name ??
                                  ""
                                }
                                onChange={(val) => {
                                  setSelectedBrands((prev) => ({
                                    ...prev,
                                    [line.id]: val,
                                  }));
                                  if (val === "__other__") {
                                    setEquivalence((prev) => ({
                                      ...prev,
                                      [line.id]: "deviation",
                                    }));
                                  } else {
                                    setEquivalence((prev) => ({
                                      ...prev,
                                      [line.id]: "equivalent",
                                    }));
                                  }
                                }}
                                items={[
                                  ...line.eligibleBrands.map((b) => ({
                                    value: b.name,
                                    label: `${b.name}${b.model ? ` · ${b.model}` : ""}${b.isPreferred ? " ★ (Preferred)" : ""}`,
                                  })),
                                  {
                                    value: "__other__",
                                    label: "Other / Alternative brand...",
                                  },
                                ]}
                              />
                              {selectedBrands[line.id] === "__other__" && (
                                <Field
                                  label="Custom brand / make"
                                  name={`customBrand:${line.id}`}
                                  value={customBrands[line.id] ?? ""}
                                  onChange={(e) =>
                                    setCustomBrands((prev) => ({
                                      ...prev,
                                      [line.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="e.g. Alternative Manufacturer"
                                  required
                                />
                              )}
                              <input
                                type="hidden"
                                name={`brand:${line.id}`}
                                value={
                                  selectedBrands[line.id] === "__other__"
                                    ? (customBrands[line.id] ?? "")
                                    : (selectedBrands[line.id] ??
                                      line.eligibleBrands.find(
                                        (b) => b.isPreferred,
                                      )?.name ??
                                      line.eligibleBrands[0]?.name ??
                                      "")
                                }
                              />
                            </div>
                          ) : (
                            <Field
                              label="Brand / make"
                              name={`brand:${line.id}`}
                              required
                            />
                          )}
                          <div className="sm:col-span-2">
                            <TextField
                              label="Offered specification"
                              name={`specification:${line.id}`}
                              required
                              defaultValue={line.specificationSnapshot}
                            />
                          </div>
                          <SelectField
                            label="Technical Compliance"
                            value={equivalence[line.id] ?? "unknown"}
                            onChange={(value) =>
                              setEquivalence((current) => ({
                                ...current,
                                [line.id]: value as Equivalence,
                              }))
                            }
                            items={[
                              { value: "equivalent", label: "Equivalent" },
                              { value: "deviation", label: "Deviation" },
                              { value: "unknown", label: "Unknown" },
                            ]}
                          />
                          <div className="space-y-1.5 sm:col-span-2">
                            <Field
                              label="Technical Compliance / Spec Notes (Optional)"
                              name={`deviation:${line.id}`}
                              value={deviationNotesMap[line.id] ?? ""}
                              onChange={(e) =>
                                setDeviationNotesMap((prev) => ({
                                  ...prev,
                                  [line.id]: e.target.value,
                                }))
                              }
                              placeholder="e.g., As per BOQ spec, UL/FM listed, or note any make/model deviation"
                              required={equivalence[line.id] === "deviation"}
                            />
                            <div className="flex flex-wrap items-center gap-1.5">
                              {[
                                { label: "As per BOQ spec", eq: "equivalent" as const },
                                { label: "ISI Marked", eq: "equivalent" as const },
                                { label: "UL / FM Approved", eq: "equivalent" as const },
                                { label: "Alternate Make / Spec Deviation", eq: "deviation" as const },
                              ].map((chip) => (
                                <Button
                                  key={chip.label}
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-[11px]"
                                  onClick={() => {
                                    setDeviationNotesMap((prev) => ({
                                      ...prev,
                                      [line.id]: chip.label,
                                    }));
                                    setEquivalence((prev) => ({
                                      ...prev,
                                      [line.id]: chip.eq,
                                    }));
                                  }}
                                >
                                  {chip.label}
                                </Button>
                              ))}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </div>
              </>
            )}

            {modal === "select" && (
              <>
                <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2">
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs"
                    variant={selectionMode === "single" ? "default" : "outline"}
                    onClick={() => setSelectionMode("single")}
                  >
                    Award Whole Offer (1 Vendor)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs"
                    variant={selectionMode === "split" ? "default" : "outline"}
                    onClick={() => setSelectionMode("split")}
                  >
                    Split Award by Line Item
                  </Button>
                </div>

                <AnimatePresence mode="wait" initial={false}>
                  {selectionMode === "single" ? (
                    <motion.div
                      key="single-award"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={TRANSITION_FAST}
                    >
                      <SelectField
                        label="Submitted offer"
                        value={offerId}
                        onChange={setOfferId}
                        items={data.offers.map((offer) => ({
                          value: offer.id,
                          label: `${offer.vendorName} · ${amount(offer.currency, offer.total)}`,
                        }))}
                      />
                    </motion.div>
                  ) : (
                    <motion.div
                      key="split-award"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={TRANSITION_FAST}
                      className="space-y-3"
                    >
                      <SelectField
                        label="Quick fill: award all lines to offer"
                        value=""
                        onChange={(chosenOfferId) => {
                          const pickedOffer = data.offers.find(
                            (o) => o.id === chosenOfferId,
                          );
                          if (!pickedOffer) return;
                          setSplitAwardsMap((prev) => {
                            const next = { ...prev };
                            data.rfqLines.forEach((rl) => {
                              const match = pickedOffer.lines.find(
                                (l) => l.rfqLineId === rl.id,
                              );
                              if (match) {
                                next[rl.id] = {
                                  offerId: pickedOffer.id,
                                  offerLineId: match.id,
                                  reason: prev[rl.id]?.reason ?? "",
                                };
                              }
                            });
                            return next;
                          });
                        }}
                        items={data.offers.map((offer) => ({
                          value: offer.id,
                          label: `Fill with ${offer.vendorName} (${offer.lines.length} lines)`,
                        }))}
                      />
                      <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
                        {data.rfqLines.map((rl) => {
                          const options = data.offers
                            .map((o) => {
                              const ol = o.lines.find(
                                (l) => l.rfqLineId === rl.id,
                              );
                              return ol ? { offer: o, offerLine: ol } : null;
                            })
                            .filter(
                              (
                                x,
                              ): x is {
                                offer: ProcurementWorkspace["offers"][number];
                                offerLine: ProcurementWorkspace["offers"][number]["lines"][number];
                              } => Boolean(x),
                            );
                          const selected = splitAwardsMap[rl.id];
                          return (
                            <div
                              key={rl.id}
                              className="space-y-2 rounded-lg border p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="font-semibold">
                                  #{rl.lineNumber} · {rl.itemNameSnapshot}
                                </span>
                                <span className="font-mono text-muted-foreground tabular-nums">
                                  {rl.quantity} {rl.unitSymbolSnapshot}
                                </span>
                              </div>
                              <div className="grid gap-2 sm:grid-cols-2">
                                <SelectField
                                  label="Winning Vendor Quote"
                                  value={selected?.offerLineId ?? ""}
                                  onChange={(offerLineId) => {
                                    const match = options.find(
                                      (opt) => opt.offerLine.id === offerLineId,
                                    );
                                    if (!match) return;
                                    setSplitAwardsMap((prev) => ({
                                      ...prev,
                                      [rl.id]: {
                                        offerId: match.offer.id,
                                        offerLineId: match.offerLine.id,
                                        reason: prev[rl.id]?.reason ?? "",
                                      },
                                    }));
                                  }}
                                  items={options.map(
                                    ({ offer, offerLine }) => ({
                                      value: offerLine.id,
                                      label: `${offer.vendorName} · ${amount(offer.currency, offerLine.unitRate)} (${offerLine.brandOffered})`,
                                    }),
                                  )}
                                />
                                <div className="space-y-1.5">
                                  <Label className="text-xs font-semibold">
                                    Line Reason (Optional)
                                  </Label>
                                  <Input
                                    className="h-9 text-xs"
                                    placeholder="Overrides overall selection reason"
                                    value={selected?.reason ?? ""}
                                    onChange={(e) =>
                                      setSplitAwardsMap((prev) => ({
                                        ...prev,
                                        [rl.id]: {
                                          offerId: prev[rl.id]?.offerId ?? "",
                                          offerLineId:
                                            prev[rl.id]?.offerLineId ?? "",
                                          reason: e.target.value,
                                        },
                                      }))
                                    }
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <TextField
                  label="Selection reason"
                  name="selectionReason"
                  required
                />
                {(data.offers.length < 2 ||
                  (selectionMode === "split" &&
                    data.rfqLines.some(
                      (rl) =>
                        data.offers.filter((o) =>
                          o.lines.some((l) => l.rfqLineId === rl.id),
                        ).length < 2,
                    ))) && (
                  <>
                    <Alert variant="destructive">
                      <AlertTitle className="text-xs font-semibold">
                        Single-source exception required
                      </AlertTitle>
                      <AlertDescription className="text-xs">
                        The default is at least two submitted vendor offers per
                        awarded scope. Explain why selection may proceed with
                        fewer.
                      </AlertDescription>
                    </Alert>
                    <TextField
                      label="Purchase-manager exception reason"
                      name="singleSourceExceptionReason"
                      required
                    />
                  </>
                )}
              </>
            )}

            {error && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}
          </div>

          <DialogFooter className="shrink-0 border-t bg-card px-6 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-9 text-xs"
              disabled={
                busy ||
                (modal === "rfq" && vendorIds.length === 0) ||
                (modal === "offer" && !vendorId) ||
                (modal === "select" &&
                  selectionMode === "single" &&
                  !offerId) ||
                (modal === "select" &&
                  selectionMode === "split" &&
                  data.rfqLines.some(
                    (rl) => !splitAwardsMap[rl.id]?.offerLineId,
                  ))
              }
            >
              {busy && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              {modal === "select" ? "Select supplier" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ExpandableSpec({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 90;

  return (
    <div className="mt-1 min-w-0">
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

function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="p-4">
        <CardDescription className="text-xs">{label}</CardDescription>
        <CardTitle className="text-sm font-semibold">{value}</CardTitle>
      </CardHeader>
    </Card>
  );
}

function SmallMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/50 p-3">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="mt-1 font-mono text-xs font-medium tabular-nums">{value}</p>
    </div>
  );
}

function TextBlock({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 whitespace-pre-wrap text-xs sm:text-sm">{value}</p>
    </div>
  );
}

function Field({
  label,
  name,
  className,
  ...props
}: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`source-${name}`} className="text-xs font-semibold">
        {label}
      </Label>
      <Input
        id={`source-${name}`}
        name={name}
        className={cn("h-9 text-sm", className)}
        {...props}
      />
    </div>
  );
}

function TextField({
  label,
  name,
  ...props
}: { label: string; name: string } & React.ComponentProps<typeof Textarea>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`source-${name}`} className="text-xs font-semibold">
        {label}
      </Label>
      <Textarea
        id={`source-${name}`}
        name={name}
        className="text-sm"
        rows={2}
        {...props}
      />
    </div>
  );
}

function SelectField({
  label,
  value,
  onChange,
  items,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  items: Array<{ value: string; label: string }>;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-semibold">{label}</Label>
      <SearchableSelect
        value={value}
        onValueChange={onChange}
        options={items}
        placeholder="Select…"
        searchPlaceholder="Search…"
        triggerClassName="h-9 text-xs"
      />
    </div>
  );
}
