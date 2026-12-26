import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRightCircle,
  Check,
  CheckCircle2,
  ChevronsUpDown,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquare,
  Minus,
  Send,
  TrendingDown,
  TrendingUp,
  UserPlus,
} from "lucide-react";
import { toast } from "sonner";
import { getApiErrorMessage } from "@/api/client";
import { convertInquiryOffers } from "@/api/procurement";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  priceInquiryDetailQuery,
  useInviteVendor,
  useSendMsg91,
  type InquiryItem,
  type PriceInquiryResponse,
} from "@/api/priceInquiry";
import { vendorLookupsQuery, type Vendor } from "@/api/masters";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { COLLAPSIBLE_PANEL } from "@/lib/motion";
import {
  buildRfqInquiryMessage,
  buildWhatsAppInquiryUrl,
  copyTextWithFallback,
} from "@/lib/rfqInquiryMessage";
import { cn } from "@/lib/utils";
import { computeVendorMatch } from "@/lib/vendorMatch";
import { SearchableSelect } from "@/components/ui/searchable-select";

interface Props {
  inquiryId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requisitionId?: string;
  rfqStatus?: string | null;
  onConverted?: () => void;
}

function formatCurrency(
  val: string | number | null | undefined,
  currency = "INR",
) {
  if (val == null || val === "") return "—";
  const num = Number(val);
  if (isNaN(num)) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

function DeltaBadge({
  current,
  previous,
}: {
  current: string;
  previous?: string;
}) {
  if (!previous)
    return (
      <Badge
        variant="outline"
        className="border-zinc-500/20 bg-zinc-500/10 font-mono text-xs text-zinc-600 dark:text-zinc-400"
      >
        New
      </Badge>
    );
  const curr = Number(current);
  const prev = Number(previous);
  if (isNaN(curr) || isNaN(prev) || prev === 0) return null;
  const pct = ((curr - prev) / prev) * 100;
  const sign = pct > 0 ? "+" : "";
  if (Math.abs(pct) < 0.01) {
    return (
      <Badge
        variant="outline"
        className="border-zinc-500/20 bg-zinc-500/10 font-mono text-xs tabular-nums text-zinc-600 dark:text-zinc-400"
      >
        <Minus className="mr-0.5 size-3" />
        0%
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-mono text-xs tabular-nums",
        pct > 0
          ? "border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400"
          : "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
      )}
    >
      {pct > 0 ? (
        <TrendingUp className="mr-0.5 size-3" />
      ) : (
        <TrendingDown className="mr-0.5 size-3" />
      )}
      {sign}
      {pct.toFixed(1)}%
    </Badge>
  );
}

export function PriceComparisonSheet({
  inquiryId,
  open,
  onOpenChange,
  requisitionId,
  rfqStatus,
  onConverted,
}: Props) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    ...priceInquiryDetailQuery(inquiryId ?? ""),
    enabled: open && Boolean(inquiryId),
  });

  const invitations = data?.invitations ?? [];
  const responses = data?.responses ?? [];
  const priceListData = data?.priceListData ?? [];
  const inquiryItems = (data?.inquiry?.items as InquiryItem[] | undefined) ?? [];
  const respondedCount = invitations.filter(
    (i) => i.invitation?.status === "responded",
  ).length;

  const convertMutation = useMutation({
    mutationFn: async () => {
      if (!requisitionId || !inquiryId) {
        throw new Error("Requisition link required to convert offers.");
      }
      return convertInquiryOffers(requisitionId, { inquiryId });
    },
    onSuccess: (res) => {
      if (res.imported.length > 0) {
        toast.success(
          `Converted ${res.imported.length} vendor response(s) into formal RFQ offers.`,
        );
      } else {
        toast.info(
          res.skipped.length > 0
            ? `No new offers converted (${res.skipped.map((s) => s.reason.replaceAll("_", " ")).join(", ")}).`
            : "No eligible vendor responses found to convert.",
        );
      }
      queryClient.invalidateQueries({
        queryKey: ["procurement", "requisitions", requisitionId],
      });
      onConverted?.();
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const [showInviteCard, setShowInviteCard] = useState(false);
  const [vendorComboboxOpen, setVendorComboboxOpen] = useState(false);
  const [selectedVendorId, setSelectedVendorId] = useState("");
  const [vendorCategoryFilter, setVendorCategoryFilter] = useState("__all__");
  const [vendorBrandFilter, setVendorBrandFilter] = useState("__all__");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [sendMsg91, setSendMsg91] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const vendorsQuery = useQuery({
    ...vendorLookupsQuery(),
    enabled: open && showInviteCard,
  });
  const allVendorList = (vendorsQuery.data?.items as Vendor[] | undefined) ?? [];
  const invitedVendorIdSet = new Set(invitations.map((i) => i.vendor.id));
  const uninvitedVendors = allVendorList.filter((v) => !invitedVendorIdSet.has(v.id));
  const availableCategories = Array.from(
    new Map(uninvitedVendors.flatMap((v) => (v.categories ?? []).map((c) => [c.id, c]))).values(),
  ).sort((a, b) => a.name.localeCompare(b.name));
  const availableBrands = Array.from(
    new Map(uninvitedVendors.flatMap((v) => (v.brands ?? []).map((b) => [b.id, b]))).values(),
  ).sort((a, b) => a.name.localeCompare(b.name));
  const targetBrandIds = new Set(
    inquiryItems.flatMap((it) => it.eligibleBrands?.map((b) => b.id) ?? []),
  );
  const targetBrandNames = new Set(
    inquiryItems
      .flatMap((it) => [
        it.brandOffered?.trim().toLowerCase(),
        ...(it.eligibleBrands?.map((b) => b.name.trim().toLowerCase()) ?? []),
      ])
      .filter((n): n is string => Boolean(n)),
  );
  const emptyCategorySet = new Set<string>();
  const vendorListWithMatch = uninvitedVendors
    .filter((v) => {
      if (vendorCategoryFilter !== "__all__" && !(v.categories ?? []).some((c) => c.id === vendorCategoryFilter)) {
        return false;
      }
      if (vendorBrandFilter !== "__all__" && !(v.brands ?? []).some((b) => b.id === vendorBrandFilter)) {
        return false;
      }
      return true;
    })
    .map((v) => ({
      vendor: v,
      match: computeVendorMatch(v, emptyCategorySet, targetBrandIds, targetBrandNames),
    }))
    .sort((a, b) => {
      if (b.match.score !== a.match.score) return b.match.score - a.match.score;
      return a.vendor.displayName.localeCompare(b.vendor.displayName);
    });
  const selectedVendor = allVendorList.find((v) => v.id === selectedVendorId);

  const inviteMutation = useInviteVendor(inquiryId ?? "");
  const sendMsg91Mutation = useSendMsg91(inquiryId ?? "");

  async function handleInvite() {
    if (!selectedVendorId || !inquiryId) return;
    try {
      const res = await inviteMutation.mutateAsync({
        vendorId: selectedVendorId,
        whatsappNumber: whatsappNumber.trim() || undefined,
        sendMsg91,
      });
      toast.success("Vendor invited successfully!");
      if (res.msg91Result?.success) {
        toast.success("WhatsApp sent via MSG91.");
      } else if (res.msg91Result && !res.msg91Result.success) {
        toast.warning(res.msg91Result.error || "Invitation link created, but WhatsApp delivery was skipped.");
      }
      setSelectedVendorId("");
      setWhatsappNumber("");
      setSendMsg91(false);
      setShowInviteCard(false);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Failed to invite vendor."));
    }
  }

  async function copyLink(url: string, token: string) {
    const ok = await copyTextWithFallback(url);
    if (ok) {
      setCopiedToken(token);
      toast.success("Link copied to clipboard!");
      setTimeout(() => setCopiedToken(null), 2500);
    } else {
      toast.error("Failed to copy link.");
    }
  }

  async function copyInquiryMessage(submissionUrl?: string | null, token?: string) {
    if (!data?.inquiry) return;
    const msg = buildRfqInquiryMessage({
      companyName: data.inquiry.companyName,
      inquiryCode: data.inquiry.inquiryCode,
      requiredByDate: data.inquiry.requiredByDate ?? data.inquiry.responseDueDate,
      deliveryCity: data.inquiry.deliveryCity,
      items: (data.inquiry.items as InquiryItem[]) ?? [],
      submissionUrl,
    });
    const ok = await copyTextWithFallback(msg);
    if (ok) {
      if (token) {
        setCopiedToken(`msg:${token}`);
        setTimeout(() => setCopiedToken(null), 2500);
      }
      toast.success("Inquiry message copied to clipboard!");
    } else {
      toast.error("Failed to copy inquiry message.");
    }
  }

  function openWhatsApp(
    _vendorName: string,
    phone: string | null | undefined,
    token?: string | null,
  ) {
    if (!data?.inquiry) return;
    const url = token ? `${window.location.origin}/vendor-price/${token}` : null;
    const message = buildRfqInquiryMessage({
      companyName: data.inquiry.companyName,
      inquiryCode: data.inquiry.inquiryCode,
      requiredByDate: data.inquiry.requiredByDate ?? data.inquiry.responseDueDate,
      deliveryCity: data.inquiry.deliveryCity,
      items: (data.inquiry.items as InquiryItem[]) ?? [],
      submissionUrl: url,
    });
    window.open(buildWhatsAppInquiryUrl(phone, message), "_blank", "noopener,noreferrer");
  }

  if (!inquiryId) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-5xl"
      >
        <TooltipProvider delayDuration={150}>
        <SheetHeader className="px-6 py-4 border-b bg-card shrink-0 pr-14">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SheetTitle className="text-lg font-semibold tracking-tight">
              Vendor Price Comparison
              {data?.inquiry ? ` — ${data.inquiry.inquiryCode}` : ""}
            </SheetTitle>
            <div className="flex flex-wrap items-center gap-1.5">
              {data?.inquiry && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyInquiryMessage(null)}
                  >
                    <Copy className="h-3.5 w-3.5 mr-1.5" />
                    Copy Inquiry Message
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-emerald-700 border-emerald-500/40 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950"
                    onClick={() => openWhatsApp("Vendor", null, null)}
                  >
                    <MessageSquare className="h-3.5 w-3.5 mr-1.5" />
                    Open in WhatsApp
                  </Button>
                </>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowInviteCard((prev) => !prev)}
              >
                <UserPlus className="h-4 w-4 mr-1.5" />
                Invite Vendor
              </Button>
            </div>
          </div>
          {data?.inquiry && (
            <SheetDescription className="text-xs text-muted-foreground mt-1">
              {data.inquiry.title}
              {data.inquiry.responseDueDate && (
                <span className="ml-2 font-medium text-foreground">
                  · Due by{" "}
                  {new Date(
                    `${data.inquiry.responseDueDate}T00:00:00`,
                  ).toLocaleDateString()}
                </span>
              )}
            </SheetDescription>
          )}
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {isLoading && (
            <div className="flex items-center justify-center h-48">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          )}

          <AnimatePresence initial={false}>
            {showInviteCard && (
              <motion.div
                key="invite-vendor-card"
                {...COLLAPSIBLE_PANEL}
                className="overflow-hidden"
              >
                <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
                  <Label className="text-sm font-semibold">
                    Invite Vendor to Quote
                  </Label>
                  {(availableCategories.length > 0 || availableBrands.length > 0) && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {availableCategories.length > 0 && (
                        <SearchableSelect
                          value={vendorCategoryFilter}
                          onValueChange={setVendorCategoryFilter}
                          placeholder="All Categories"
                          searchPlaceholder="Filter category…"
                          options={[
                            { value: "__all__", label: "All Categories" },
                            ...availableCategories.map((c) => ({ value: c.id, label: c.name })),
                          ]}
                        />
                      )}
                      {availableBrands.length > 0 && (
                        <SearchableSelect
                          value={vendorBrandFilter}
                          onValueChange={setVendorBrandFilter}
                          placeholder="All Brands"
                          searchPlaceholder="Filter brand…"
                          options={[
                            { value: "__all__", label: "All Brands" },
                            ...availableBrands.map((b) => ({ value: b.id, label: b.name })),
                          ]}
                        />
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Popover
                      open={vendorComboboxOpen}
                      onOpenChange={setVendorComboboxOpen}
                    >
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          role="combobox"
                          aria-expanded={vendorComboboxOpen}
                          className="h-9 w-full justify-between font-normal text-xs"
                        >
                          <span className="truncate">
                            {selectedVendor
                              ? `${selectedVendor.displayName} (${selectedVendor.code})`
                              : vendorsQuery.isLoading
                                ? "Loading vendors…"
                                : "Search and choose vendor…"}
                          </span>
                          <ChevronsUpDown className="ml-2 size-3.5 shrink-0 opacity-50" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                        <Command>
                          <CommandInput
                            placeholder="Search vendor name or code…"
                            className="h-9 text-xs"
                          />
                          <CommandList>
                            <CommandEmpty>No vendor found.</CommandEmpty>
                            <CommandGroup>
                              {vendorListWithMatch.map(({ vendor: v, match }) => (
                                <CommandItem
                                  key={v.id}
                                  value={`${v.displayName} ${v.code} ${(v.categories ?? []).map((c) => c.name).join(" ")} ${(v.brands ?? []).map((b) => b.name).join(" ")}`}
                                  onSelect={() => {
                                    setSelectedVendorId(v.id);
                                    if (!whatsappNumber && v.primaryContact?.phone) {
                                      setWhatsappNumber(v.primaryContact.phone);
                                    }
                                    setVendorComboboxOpen(false);
                                  }}
                                  className="text-xs"
                                >
                                  <Check
                                    className={cn(
                                      "mr-2 size-3.5 shrink-0",
                                      selectedVendorId === v.id
                                        ? "opacity-100"
                                        : "opacity-0",
                                    )}
                                  />
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex items-center gap-2">
                                      <span className="truncate font-medium">
                                        {v.displayName}
                                      </span>
                                      <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                                        {v.code}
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
                                </CommandItem>
                              ))}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                    <Input
                      className="h-9 text-xs font-mono"
                      placeholder="WhatsApp Number (e.g. +91 98765 43210)"
                      value={whatsappNumber}
                      onChange={(e) => setWhatsappNumber(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="send-msg91-comp"
                        checked={sendMsg91}
                        onCheckedChange={(checked) => setSendMsg91(!!checked)}
                      />
                      <Label
                        htmlFor="send-msg91-comp"
                        className="cursor-pointer text-xs font-normal leading-tight text-foreground"
                      >
                        Send via MSG91 WhatsApp automatically
                      </Label>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setShowInviteCard(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={handleInvite}
                        disabled={inviteMutation.isPending || !selectedVendorId}
                      >
                        {inviteMutation.isPending && (
                          <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                        )}
                        {inviteMutation.isPending
                          ? "Inviting…"
                          : "Send Invitation"}
                      </Button>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

        {data && (
          <div className="mt-5 space-y-6">
            {/* Vendor invitations status summary bar */}
            <div>
              <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Invited Vendors ({invitations.length})
              </Label>
              {invitations.length === 0 ? (
                <p className="text-sm text-muted-foreground mt-1">
                  No vendors invited yet.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 mt-2">
                  {invitations.map(({ vendor, invitation }) => {
                    const submissionUrl = `${window.location.origin}/vendor-price/${invitation.token}`;
                    return (
                      <div
                        key={vendor.id}
                        className="rounded-lg border p-2.5 bg-card text-xs space-y-1.5 shadow-xs"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 truncate">
                            {invitation.status === "responded" ? (
                              <span className="relative flex h-2 w-2 mr-1">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                              </span>
                            ) : invitation.status === "sent" ? (
                              <span className="relative flex h-2 w-2 mr-1">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full h-2 w-2 mr-1 bg-muted-foreground/50" />
                            )}
                            <p className="font-semibold text-foreground truncate">
                              {vendor.displayName}
                            </p>
                          </div>
                          <Badge
                            variant="outline"
                            className={cn(
                              "h-5 text-[10px]",
                              invitation.status === "responded" &&
                                "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                              invitation.status === "sent" &&
                                "border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400",
                              invitation.status !== "responded" &&
                                invitation.status !== "sent" &&
                                "border-zinc-500/20 bg-zinc-500/10 text-zinc-600 dark:text-zinc-400",
                            )}
                          >
                            {invitation.status === "responded" ? (
                              <CheckCircle2 className="mr-1 size-3" />
                            ) : (
                              <Clock className="mr-1 size-3" />
                            )}
                            {invitation.status}
                          </Badge>
                        </div>
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span className="font-mono text-xs tabular-nums">
                            {invitation.whatsappNumber || vendor.primaryPhone || "No phone"}
                          </span>
                          <div className="flex items-center gap-1">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-7"
                                  aria-label="Copy Inquiry Message"
                                  onClick={() =>
                                    void copyInquiryMessage(
                                      submissionUrl,
                                      invitation.token,
                                    )
                                  }
                                >
                                  {copiedToken === `msg:${invitation.token}` ? (
                                    <CheckCircle2 className="size-3.5 text-emerald-600" />
                                  ) : (
                                    <MessageSquare className="size-3.5 text-primary" />
                                  )}
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Copy Inquiry Message</TooltipContent>
                            </Tooltip>

                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-7"
                                  aria-label="Copy self-fill link"
                                  onClick={() =>
                                    copyLink(submissionUrl, invitation.token)
                                  }
                                >
                                  {copiedToken === invitation.token ? (
                                    <CheckCircle2 className="size-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="size-3.5" />
                                  )}
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Copy link</TooltipContent>
                            </Tooltip>

                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-7 text-emerald-600 hover:text-emerald-700"
                                  aria-label="Open in WhatsApp"
                                  onClick={() =>
                                    openWhatsApp(
                                      vendor.displayName,
                                      invitation.whatsappNumber ?? vendor.primaryPhone,
                                      invitation.token,
                                    )
                                  }
                                >
                                  <MessageSquare className="size-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Open in WhatsApp</TooltipContent>
                            </Tooltip>

                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-7"
                                  aria-label="Preview link"
                                  onClick={() =>
                                    window.open(submissionUrl, "_blank")
                                  }
                                >
                                  <ExternalLink className="size-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>
                                Preview vendor link
                              </TooltipContent>
                            </Tooltip>

                            {invitation.whatsappNumber && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-7"
                                    aria-label="Re-send MSG91 WhatsApp"
                                    onClick={async () => {
                                      const res =
                                        await sendMsg91Mutation.mutateAsync(
                                          invitation.id,
                                        );
                                      if (res.success)
                                        toast.success("MSG91 WhatsApp sent.");
                                      else
                                        toast.error(res.error || "Failed.");
                                    }}
                                  >
                                    <Send className="size-3.5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  Retry MSG91 send
                                </TooltipContent>
                              </Tooltip>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Price comparison matrix */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Price Comparison Matrix (Old vs New Quotes)
              </Label>

              {invitations.length === 0 ? (
                <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                  Invite vendors above to start comparing prices.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border shadow-sm">
                  <Table>
                    <TableHeader className="bg-muted/50">
                      <TableRow>
                        <TableHead className="sticky left-0 z-10 min-w-48 bg-muted/95 font-semibold backdrop-blur-xs">
                          Item & Details
                        </TableHead>
                        {invitations.map(({ vendor, invitation }) => (
                          <TableHead key={vendor.id} className="min-w-44">
                            <div className="font-semibold text-foreground">
                              {vendor.displayName}
                            </div>
                            <div className="font-mono text-[11px] font-normal text-muted-foreground">
                              {vendor.code} · {invitation.status}
                            </div>
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {inquiryItems.map(
                        (item, idx) => (
                          <TableRow
                            key={idx}
                            className="transition-colors duration-150 hover:bg-muted/40"
                          >
                            <TableCell className="sticky left-0 z-10 bg-card align-top">
                              <p className="font-medium text-foreground">
                                {item.itemName}
                              </p>
                              <div className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                                {item.quantity && (
                                  <Badge
                                    variant="outline"
                                    className="font-mono text-[10px] tabular-nums"
                                  >
                                    {item.quantity} {item.unit}
                                  </Badge>
                                )}
                                {item.itemCode && (
                                  <span>Code: {item.itemCode}</span>
                                )}
                              </div>
                              {item.specification && (
                                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                                  {item.specification}
                                </p>
                              )}
                            </TableCell>

                            {invitations.map(({ vendor, invitation }) => {
                              // Find matching response for this vendor + item
                              const resp = responses.find(
                                (r: PriceInquiryResponse) =>
                                  r.vendorId === vendor.id &&
                                  (r.itemRef as InquiryItem).itemName ===
                                    item.itemName,
                              );

                              // Find previous rate on file in vendorPriceLists
                              const prevPrice = item.itemId
                                ? priceListData.find(
                                    (p) =>
                                      p.vendorId === vendor.id &&
                                      p.itemId === item.itemId,
                                  )
                                : undefined;

                              return (
                                <TableCell
                                  key={vendor.id}
                                  className="align-top"
                                >
                                  {resp ? (
                                    <div className="space-y-1.5">
                                      <div className="flex flex-wrap items-baseline gap-1.5">
                                        <span className="font-mono text-base font-semibold tabular-nums text-foreground">
                                          {formatCurrency(
                                            resp.unitRate,
                                            resp.currency,
                                          )}
                                        </span>
                                        <DeltaBadge
                                          current={resp.unitRate}
                                          previous={prevPrice?.unitRate}
                                        />
                                      </div>

                                      {prevPrice && (
                                        <p className="font-mono text-xs tabular-nums text-muted-foreground">
                                          Old price:{" "}
                                          {formatCurrency(
                                            prevPrice.unitRate,
                                            prevPrice.currency,
                                          )}
                                        </p>
                                      )}

                                      <div className="flex flex-wrap gap-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                                        {resp.leadTimeDays != null && (
                                          <span className="rounded bg-muted px-1.5 py-0.5">
                                            {resp.leadTimeDays}d lead
                                          </span>
                                        )}
                                        {resp.moq && (
                                          <span className="rounded bg-muted px-1.5 py-0.5">
                                            MOQ: {resp.moq}
                                          </span>
                                        )}
                                      </div>

                                      {resp.notes && (
                                        <p className="mt-1 border-l-2 pl-2 text-xs italic text-muted-foreground">
                                          "{resp.notes}"
                                        </p>
                                      )}
                                    </div>
                                  ) : invitation.status === "responded" ? (
                                    <span className="text-xs italic text-muted-foreground">
                                      Not quoted for this item
                                    </span>
                                  ) : (
                                    <div className="text-xs text-muted-foreground">
                                      <span className="mr-1.5 inline-block size-2 rounded-full bg-amber-400" />
                                      Pending quote
                                      {prevPrice && (
                                        <p className="mt-1 font-mono tabular-nums text-muted-foreground">
                                          Old rate:{" "}
                                          {formatCurrency(
                                            prevPrice.unitRate,
                                            prevPrice.currency,
                                          )}
                                        </p>
                                      )}
                                    </div>
                                  )}
                                </TableCell>
                              );
                            })}
                          </TableRow>
                        ),
                      )}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          </div>
        )}
        </div>

        <SheetFooter className="flex shrink-0 flex-row items-center justify-between gap-3 border-t bg-card px-6 py-3 sm:justify-between">
          <div className="font-mono text-xs tabular-nums text-muted-foreground">
            {data?.inquiry && (
              <span>
                {data.inquiry.inquiryCode} • {respondedCount} of{" "}
                {invitations.length} vendor(s) responded
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {requisitionId && rfqStatus === "open" && respondedCount > 0 && (
              <Button
                size="sm"
                onClick={() => convertMutation.mutate()}
                disabled={convertMutation.isPending}
              >
                {convertMutation.isPending ? (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                ) : (
                  <ArrowRightCircle className="mr-1.5 size-3.5" />
                )}
                Convert Responses to Formal Offers
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </SheetFooter>
        </TooltipProvider>
      </SheetContent>
    </Sheet>
  );
}
