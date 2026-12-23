import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building, Eye, Loader2, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  DEFAULT_DOCUMENT_LABELS,
  DEFAULT_DOCUMENT_TITLES,
  DEFAULT_SECTION_BAND_COLOR,
  DEFAULT_SUB_SECTION_BAND_COLOR,
  DEFAULT_TOTAL_ROW_COLOR,
  contrastRatio,
  deriveBrandPalette,
  normalizeSectionBandColor,
  pickHighestContrastTextColor,
  type MarkupBasis,
  type SharedDocumentData,
} from "@fire-safety/shared/pdf-templates";
import { LiveDocumentPreview } from "@/components/shared/LiveDocumentPreview";

import {
  companyDocumentBrandingQuery,
  companySettingsQuery,
  employeesQuery,
  removeCompanyBrandingImage,
  updateCompanySettings,
  updateDocumentBranding,
  uploadCompanyBrandingImage,
  type BrandingSlot,
  type BrochurePlacement,
  type CompanyQuotationSettings,
  type PdfDocumentLabelsConfig,
  type PdfDocumentTitlesConfig,
  type PdfHeaderMode,
  type PdfRepeatMode,
  type PdfTemplateStyle,
  type PdfTermsPlacement,
  type QuotationParentPricingMode,
  type QuotationPdfColumnsConfig,
} from "@/api/admin";
import { getApiErrorMessage } from "@/api/client";
import { UploadDropzone } from "@/components/UploadDropzone";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";

export function CompanySettingsPage() {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery(companySettingsQuery());
  const usersQuery = useQuery(employeesQuery({ status: "active", page: 1, pageSize: 100 }));

  const brandingQuery = useQuery(companyDocumentBrandingQuery());

  const [legalName, setLegalName] = useState("");
  const [tradeName, setTradeName] = useState("");
  const [tagline, setTagline] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [gstin, setGstin] = useState("");
  const [pan, setPan] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [documentNumberPrefix, setDocumentNumberPrefix] = useState("FS");
  const [isProductionCommercialEnabled, setIsProductionCommercialEnabled] = useState(false);
  const [defaultSupervisorUserId, setDefaultSupervisorUserId] = useState<string>("none");
  const [adminOverrideDualApprovalThreshold, setAdminOverrideDualApprovalThreshold] =
    useState("500000.00");
  const [bankName, setBankName] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [ifscCode, setIfscCode] = useState("");
  const [branchName, setBranchName] = useState("");
  const [upiId, setUpiId] = useState("");

  const [allowedModes, setAllowedModes] = useState<QuotationParentPricingMode[]>(
    () =>
      brandingQuery.data?.quotationSettings?.allowedParentPricingModes ?? [
        "lump_sum_parent",
        "rollup_children",
      ],
  );
  const [defaultMode, setDefaultMode] = useState<QuotationParentPricingMode>(
    () =>
      brandingQuery.data?.quotationSettings?.defaultParentPricingMode ??
      "rollup_children",
  );
  const [defaultPdfTemplate, setDefaultPdfTemplate] = useState<PdfTemplateStyle>(
    () => brandingQuery.data?.quotationSettings?.defaultPdfTemplate ?? "professional",
  );
  const [headerMode, setHeaderMode] = useState<PdfHeaderMode>(
    () => brandingQuery.data?.quotationSettings?.headerMode ?? "logo_and_text",
  );
  const [sectionBandColor, setSectionBandColor] = useState<string>(
    () => brandingQuery.data?.quotationSettings?.sectionBandColor ?? DEFAULT_SECTION_BAND_COLOR,
  );
  const [subSectionBandColor, setSubSectionBandColor] = useState<string>(
    () =>
      brandingQuery.data?.quotationSettings?.subSectionBandColor ??
      DEFAULT_SUB_SECTION_BAND_COLOR,
  );
  const [totalRowColor, setTotalRowColor] = useState<string>(
    () =>
      brandingQuery.data?.quotationSettings?.totalRowColor ??
      DEFAULT_TOTAL_ROW_COLOR,
  );
  const [defaultMarkupBasis, setDefaultMarkupBasis] = useState<MarkupBasis>(
    () =>
      brandingQuery.data?.quotationSettings?.defaultMarkupBasis ??
      "supply_and_labour",
  );
  const [showColorPreview, setShowColorPreview] = useState(false);
  const [showFooterBanner, setShowFooterBanner] = useState<boolean>(
    () => brandingQuery.data?.quotationSettings?.showFooterBanner ?? true,
  );
  const [showSummaryCover, setShowSummaryCover] = useState<boolean>(
    () => brandingQuery.data?.quotationSettings?.showSummaryCover ?? true,
  );
  const [showBrochurePage, setShowBrochurePage] = useState<boolean>(
    () => brandingQuery.data?.quotationSettings?.showBrochurePage ?? false,
  );
  const [brochurePlacement, setBrochurePlacement] = useState<BrochurePlacement>(
    () => brandingQuery.data?.quotationSettings?.brochurePlacement ?? "front_cover",
  );
  const [repeatLetterheadMode, setRepeatLetterheadMode] = useState<PdfRepeatMode>(
    () => brandingQuery.data?.quotationSettings?.repeatLetterheadMode ?? "every_page",
  );
  const [repeatMetaBoxMode, setRepeatMetaBoxMode] = useState<PdfRepeatMode>(
    () => brandingQuery.data?.quotationSettings?.repeatMetaBoxMode ?? "first_page_only",
  );
  const [termsPlacement, setTermsPlacement] = useState<PdfTermsPlacement>(
    () => brandingQuery.data?.quotationSettings?.termsPlacement ?? "after_summary",
  );
  const [titles, setTitles] = useState<PdfDocumentTitlesConfig>(
    () => brandingQuery.data?.quotationSettings?.titles ?? { ...DEFAULT_DOCUMENT_TITLES },
  );
  const [labels, setLabels] = useState<PdfDocumentLabelsConfig>(
    () => brandingQuery.data?.quotationSettings?.labels ?? { ...DEFAULT_DOCUMENT_LABELS },
  );
  const [pdfColumns, setPdfColumns] = useState<QuotationPdfColumnsConfig>(
    () =>
      brandingQuery.data?.quotationSettings?.pdfColumns ?? {
        showMakeModel: true,
        showUnitRate: true,
        showAmount: true,
        showSupplyRate: false,
        showLabourRate: false,
        showSectionTotals: true,
        showSignatureAndStamp: true,
      },
  );
  const [slotErrors, setSlotErrors] = useState<Partial<Record<BrandingSlot, string | null>>>({});

  useEffect(() => {
    const b = brandingQuery.data?.quotationSettings;
    if (!b) return;
    setAllowedModes(b.allowedParentPricingModes);
    setDefaultMode(b.defaultParentPricingMode);
    setDefaultPdfTemplate(b.defaultPdfTemplate);
    setHeaderMode(b.headerMode);
    setSectionBandColor(b.sectionBandColor);
    setSubSectionBandColor(b.subSectionBandColor ?? DEFAULT_SUB_SECTION_BAND_COLOR);
    setTotalRowColor(b.totalRowColor ?? DEFAULT_TOTAL_ROW_COLOR);
    setDefaultMarkupBasis(b.defaultMarkupBasis ?? "supply_and_labour");
    setShowFooterBanner(b.showFooterBanner ?? true);
    setShowSummaryCover(b.showSummaryCover ?? (b.defaultPdfTemplate === "professional"));
    setShowBrochurePage(b.showBrochurePage ?? false);
    setBrochurePlacement(b.brochurePlacement ?? "front_cover");
    setRepeatLetterheadMode(b.repeatLetterheadMode ?? "every_page");
    setRepeatMetaBoxMode(b.repeatMetaBoxMode ?? "first_page_only");
    setTermsPlacement(b.termsPlacement ?? "after_summary");
    setTitles(b.titles ?? { ...DEFAULT_DOCUMENT_TITLES });
    setLabels(b.labels ?? { ...DEFAULT_DOCUMENT_LABELS });
    setPdfColumns(b.pdfColumns);
  }, [brandingQuery.data]);

  useEffect(() => {
    const s = settingsQuery.data;
    if (!s) return;
    setLegalName(s.legalName ?? "");
    setTradeName(s.tradeName ?? "");
    setTagline(s.tagline ?? "");
    setAddressLine(s.addressLine ?? "");
    setGstin(s.gstin ?? "");
    setPan(s.pan ?? "");
    setContactPhone(s.contactPhone ?? "");
    setContactEmail(s.contactEmail ?? "");
    setDocumentNumberPrefix(s.documentNumberPrefix ?? "FS");
    setIsProductionCommercialEnabled(s.isProductionCommercialEnabled);
    setDefaultSupervisorUserId(s.defaultSupervisorUserId ?? "none");
    setAdminOverrideDualApprovalThreshold(s.adminOverrideDualApprovalThreshold ?? "");
    setBankName(s.bankAccountDetailsJson?.bankName ?? "");
    setAccountName(s.bankAccountDetailsJson?.accountName ?? "");
    setAccountNumber(s.bankAccountDetailsJson?.accountNumber ?? "");
    setIfscCode(s.bankAccountDetailsJson?.ifscCode ?? "");
    setBranchName(s.bankAccountDetailsJson?.branchName ?? "");
    setUpiId(s.bankAccountDetailsJson?.upiId ?? "");
  }, [settingsQuery.data]);

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!settingsQuery.data) throw new Error("Settings not loaded.");
      return updateCompanySettings({
        expectedVersion: settingsQuery.data.rowVersion,
        legalName: legalName || null,
        tradeName: tradeName || null,
        tagline: tagline || null,
        addressLine: addressLine || null,
        gstin: gstin || null,
        pan: pan || null,
        contactPhone: contactPhone || null,
        contactEmail: contactEmail || null,
        documentNumberPrefix: documentNumberPrefix.trim().toUpperCase(),
        isProductionCommercialEnabled,
        defaultSupervisorUserId:
          defaultSupervisorUserId === "none" ? null : defaultSupervisorUserId,
        adminOverrideDualApprovalThreshold:
          adminOverrideDualApprovalThreshold.trim() === ""
            ? null
            : adminOverrideDualApprovalThreshold.trim(),
        bankAccountDetailsJson: {
          bankName: bankName || undefined,
          accountName: accountName || undefined,
          accountNumber: accountNumber || undefined,
          ifscCode: ifscCode || undefined,
          branchName: branchName || undefined,
          upiId: upiId || undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success("Company commercial settings saved.");
      void queryClient.invalidateQueries({ queryKey: ["admin", "company-settings"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const brandingUploadMutation = useMutation({
    mutationFn: async ({ slot, file }: { slot: BrandingSlot; file: File }) => {
      setSlotErrors((prev) => ({ ...prev, [slot]: null }));
      return uploadCompanyBrandingImage(slot, file);
    },
    onSuccess: (_data, variables) => {
      const labelMap: Record<BrandingSlot, string> = {
        full_letterhead: "Full letterhead banner",
        full_footer: "Full footer banner",
        brochure_page: "Brochure cover / back page",
        logo: "Company letterhead logo",
        signature: "Authorized signature",
        stamp: "Company stamp",
      };
      toast.success(`${labelMap[variables.slot]} converted to WebP and saved.`);
      void queryClient.invalidateQueries({ queryKey: ["admin", "company-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "bootstrap"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "document-branding-data-urls"] });
    },
    onError: (err, variables) => {
      const msg = getApiErrorMessage(err);
      setSlotErrors((prev) => ({ ...prev, [variables.slot]: msg }));
      toast.error(msg);
    },
  });

  const brandingRemoveMutation = useMutation({
    mutationFn: (slot: BrandingSlot) => removeCompanyBrandingImage(slot),
    onSuccess: (_data, slot) => {
      const labelMap: Record<BrandingSlot, string> = {
        full_letterhead: "Full letterhead banner",
        full_footer: "Full footer banner",
        brochure_page: "Brochure cover / back page",
        logo: "Logo",
        signature: "Signature",
        stamp: "Stamp",
      };
      toast.success(`${labelMap[slot]} removed.`);
      void queryClient.invalidateQueries({ queryKey: ["admin", "company-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "bootstrap"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "document-branding-data-urls"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const normalizedHexBand = useMemo(
    () => normalizeSectionBandColor(sectionBandColor, DEFAULT_SECTION_BAND_COLOR),
    [sectionBandColor],
  );
  const normalizedHexSubBand = useMemo(
    () => normalizeSectionBandColor(subSectionBandColor, DEFAULT_SUB_SECTION_BAND_COLOR),
    [subSectionBandColor],
  );
  const normalizedHexTotalRow = useMemo(
    () => normalizeSectionBandColor(totalRowColor, DEFAULT_TOTAL_ROW_COLOR),
    [totalRowColor],
  );
  const derivedPalette = useMemo(
    () =>
      deriveBrandPalette(normalizedHexBand, {
        subSectionBandColor: normalizedHexSubBand,
        totalRowColor: normalizedHexTotalRow,
      }),
    [normalizedHexBand, normalizedHexSubBand, normalizedHexTotalRow],
  );
  const sectionBandContrastInk = useMemo(
    () => pickHighestContrastTextColor(normalizedHexBand),
    [normalizedHexBand],
  );
  const sectionBandContrastRatio = useMemo(
    () => contrastRatio(normalizedHexBand, sectionBandContrastInk),
    [normalizedHexBand, sectionBandContrastInk],
  );
  const subBandContrastRatio = useMemo(
    () => contrastRatio(normalizedHexSubBand, derivedPalette.subBandText),
    [normalizedHexSubBand, derivedPalette.subBandText],
  );
  const totalRowContrastRatio = useMemo(
    () => contrastRatio(normalizedHexTotalRow, derivedPalette.totalRowText),
    [normalizedHexTotalRow, derivedPalette.totalRowText],
  );
  const hexColorValid =
    /^#[0-9A-Fa-f]{6}$/.test(sectionBandColor.trim()) &&
    /^#[0-9A-Fa-f]{6}$/.test(subSectionBandColor.trim()) &&
    /^#[0-9A-Fa-f]{6}$/.test(totalRowColor.trim());

  const saveDocumentBrandingMutation = useMutation({
    mutationFn: () => {
      const payload: CompanyQuotationSettings & { expectedVersion?: number } = {
        expectedVersion: brandingQuery.data?.expectedVersion,
        allowedParentPricingModes: allowedModes,
        defaultParentPricingMode: defaultMode,
        defaultMarkupBasis,
        defaultPdfTemplate,
        sectionBandColor: sectionBandColor.trim().toUpperCase(),
        subSectionBandColor: subSectionBandColor.trim().toUpperCase(),
        totalRowColor: totalRowColor.trim().toUpperCase(),
        headerMode,
        showFooterBanner,
        showSummaryCover,
        showBrochurePage,
        brochurePlacement,
        repeatLetterheadMode,
        repeatMetaBoxMode,
        termsPlacement,
        titles: {
          summaryPageTitle: titles.summaryPageTitle.trim() || DEFAULT_DOCUMENT_TITLES.summaryPageTitle,
          summarySectionHeading: titles.summarySectionHeading.trim() || DEFAULT_DOCUMENT_TITLES.summarySectionHeading,
          detailPageTitle: titles.detailPageTitle.trim() || DEFAULT_DOCUMENT_TITLES.detailPageTitle,
          detailSectionHeading: titles.detailSectionHeading.trim() || DEFAULT_DOCUMENT_TITLES.detailSectionHeading,
        },
        labels: {
          rateColumnLabel: labels.rateColumnLabel.trim() || DEFAULT_DOCUMENT_LABELS.rateColumnLabel,
          amountColumnLabel: labels.amountColumnLabel.trim() || DEFAULT_DOCUMENT_LABELS.amountColumnLabel,
          subtotalRowLabel: labels.subtotalRowLabel.trim() || DEFAULT_DOCUMENT_LABELS.subtotalRowLabel,
        },
        pdfColumns,
      };
      return updateDocumentBranding(payload);
    },
    onSuccess: () => {
      toast.success("Document branding and Quotation PDF settings saved.");
      void queryClient.invalidateQueries({ queryKey: ["admin", "company-settings"] });
      void queryClient.invalidateQueries({ queryKey: ["platform", "document-branding-data-urls"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const columnPreviewHeaders = useMemo(() => {
    const cols = ["Sr.", "Description"];
    if (pdfColumns.showMakeModel) cols.push("Make / Model");
    cols.push("Unit", "Qty");
    if (pdfColumns.showSupplyRate) cols.push("Supply Rate");
    if (pdfColumns.showLabourRate) cols.push("Labour Rate");
    if (pdfColumns.showUnitRate) cols.push(labels.rateColumnLabel || "RATE");
    if (pdfColumns.showAmount) cols.push(labels.amountColumnLabel || "AMOUNT");
    return cols;
  }, [pdfColumns, labels]);

  const missingCommercialColumnError =
    pdfColumns.showSectionTotals &&
    !pdfColumns.showUnitRate &&
    !pdfColumns.showAmount &&
    !pdfColumns.showSupplyRate &&
    !pdfColumns.showLabourRate;

  const toggleAllowedMode = (mode: QuotationParentPricingMode, checked: boolean) => {
    if (checked) {
      const next = Array.from(new Set([...allowedModes, mode])) as QuotationParentPricingMode[];
      setAllowedModes(next);
      return;
    }
    if (allowedModes.length <= 1) {
      toast.error("At least one parent pricing mode must remain enabled.");
      return;
    }
    const next = allowedModes.filter((m) => m !== mode);
    setAllowedModes(next);
    if (!next.includes(defaultMode) && next[0]) {
      setDefaultMode(next[0]);
    }
  };

  if (settingsQuery.isLoading) {
    return <Skeleton className="h-80 w-full" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Building className="size-6 text-primary" />
            Company &amp; PDF Commercial Settings
          </h1>
          <p className="text-sm text-muted-foreground">
            Configure legal identity, tax registrations, bank letterhead details, escalation supervisor, and official PDF mode.
          </p>
        </div>
        <Badge variant={isProductionCommercialEnabled ? "default" : "secondary"}>
          {isProductionCommercialEnabled ? "Production Commercial Mode" : "Demo / Pilot Watermark Active"}
        </Badge>
      </div>

      {settingsQuery.isError && (
        <Alert variant="destructive">
          <AlertTitle>Failed to load settings</AlertTitle>
          <AlertDescription>{getApiErrorMessage(settingsQuery.error)}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Corporate Identity &amp; Tax Profile</CardTitle>
            <CardDescription>Injected into newly issued Quotations, Invoices, Purchase Orders, and AMC Reports.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Legal Entity Name</Label>
                <Input value={legalName} onChange={(e) => setLegalName(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Trade / Letterhead Name</Label>
                <Input value={tradeName} onChange={(e) => setTradeName(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">Letterhead Tagline</Label>
                <Input value={tagline} onChange={(e) => setTagline(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">Registered Address</Label>
                <Textarea value={addressLine} onChange={(e) => setAddressLine(e.target.value)} rows={2} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">GSTIN</Label>
                <Input
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="24AAAAA0000A1Z5"
                  className="h-9 font-mono uppercase"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">PAN</Label>
                <Input
                  value={pan}
                  onChange={(e) => setPan(e.target.value.toUpperCase())}
                  placeholder="AAAAA0000A"
                  className="h-9 font-mono uppercase"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Contact Phone</Label>
                <Input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Contact Email</Label>
                <Input value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Document Number Prefix</Label>
                <Input
                  value={documentNumberPrefix}
                  onChange={(e) => setDocumentNumberPrefix(e.target.value.toUpperCase())}
                  className="h-9 font-mono uppercase"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Default Escalation Supervisor</Label>
                <Select
                  value={defaultSupervisorUserId}
                  onValueChange={setDefaultSupervisorUserId}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue placeholder="Fallback to Management role" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Management role (auto)</SelectItem>
                    {(usersQuery.data?.items ?? []).map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name} ({u.email})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label
                  htmlFor="dual-approval-threshold"
                  className="text-xs font-semibold"
                >
                  Admin Override Dual-Approval Threshold (INR)
                </Label>
                <Input
                  id="dual-approval-threshold"
                  type="number"
                  min="0"
                  step="0.01"
                  value={adminOverrideDualApprovalThreshold}
                  onChange={(e) => setAdminOverrideDualApprovalThreshold(e.target.value)}
                  placeholder="500000.00 (leave empty to disable monetary dual-approval)"
                  className="h-9 font-mono"
                />
                <p className="text-xs text-muted-foreground">
                  Administrator self-approvals at or above this amount require a second approver&apos;s countersignature before execution. Leave blank to disable monetary threshold gating.
                </p>
              </div>
            </div>

            <div className="rounded-lg border p-4 space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Bank Account Details (For Invoices &amp; Quotations)
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Input placeholder="Bank Name" value={bankName} onChange={(e) => setBankName(e.target.value)} className="h-9 text-xs" />
                <Input placeholder="Account Name" value={accountName} onChange={(e) => setAccountName(e.target.value)} className="h-9 text-xs" />
                <Input placeholder="Account Number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} className="h-9 font-mono text-xs" />
                <Input placeholder="IFSC Code" value={ifscCode} onChange={(e) => setIfscCode(e.target.value.toUpperCase())} className="h-9 font-mono text-xs uppercase" />
                <Input placeholder="Branch Name" value={branchName} onChange={(e) => setBranchName(e.target.value)} className="h-9 text-xs" />
                <Input placeholder="UPI ID (optional)" value={upiId} onChange={(e) => setUpiId(e.target.value)} className="h-9 text-xs" />
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-lg border bg-muted/30 p-4">
              <Checkbox
                id="prod-commercial-toggle"
                checked={isProductionCommercialEnabled}
                onCheckedChange={(c) => setIsProductionCommercialEnabled(Boolean(c))}
              />
              <div className="space-y-1">
                <Label htmlFor="prod-commercial-toggle" className="text-sm font-semibold cursor-pointer flex items-center gap-1.5">
                  <ShieldCheck className="size-4 text-primary" />
                  Enable Production Commercial PDF Output
                </Label>
                <p className="text-xs text-muted-foreground">
                  Removes "DEMO / NOT FOR PRODUCTION" banners and applies company branding on newly issued PDFs. Stored historical PDF snapshots remain immutable.
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <Button disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                {saveMutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                Save Commercial Settings
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Document Branding Assets (WebP)</CardTitle>
            <CardDescription>
              PNG, JPEG, or WebP up to 5 MiB. Automatically compressed to transparent WebP on upload.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {(
              [
                {
                  slot: "full_letterhead" as const,
                  title: "Full Letterhead Banner",
                  helper: "Wide aspect banner (recommended 2480 x 400–600 px), converted to .webp.",
                  policyKey: "companyFullLetterhead" as const,
                  hasAsset: brandingQuery.data?.hasFullLetterhead ?? false,
                  versionTag: brandingQuery.data?.expectedVersion ?? 1,
                  wide: true,
                },
                {
                  slot: "full_footer" as const,
                  title: "Full Footer Banner",
                  helper: "Wide footer strip at the bottom of generated PDFs (max 2480 x 350 px), converted to .webp.",
                  policyKey: "companyFullFooter" as const,
                  hasAsset: brandingQuery.data?.hasFullFooter ?? false,
                  versionTag: brandingQuery.data?.expectedVersion ?? 1,
                  wide: true,
                },
                {
                  slot: "brochure_page" as const,
                  title: "Brochure Cover / Back Page",
                  helper: "Full-bleed A4 portrait cover or back page (max 1654 x 2339 px), converted to .webp.",
                  policyKey: "companyBrochurePage" as const,
                  hasAsset: brandingQuery.data?.hasBrochurePage ?? false,
                  versionTag: brandingQuery.data?.expectedVersion ?? 1,
                  wide: true,
                },
                {
                  slot: "logo" as const,
                  title: "Company Letterhead Logo",
                  helper: "Compact logo resized inside 1200x400 px for document headers.",
                  policyKey: "companyLogo" as const,
                  hasAsset: brandingQuery.data?.hasLogo ?? Boolean(settingsQuery.data?.logoStorageName),
                  versionTag: settingsQuery.data?.rowVersion ?? brandingQuery.data?.expectedVersion ?? 1,
                  wide: false,
                },
                {
                  slot: "signature" as const,
                  title: "Authorized Signature",
                  helper: "Resized inside 600x250 px above the signatory line.",
                  policyKey: "companySignature" as const,
                  hasAsset: brandingQuery.data?.hasSignature ?? false,
                  versionTag: brandingQuery.data?.expectedVersion ?? 1,
                  wide: false,
                },
                {
                  slot: "stamp" as const,
                  title: "Company Stamp / Seal",
                  helper: "Resized inside 500x500 px with transparent WebP alpha.",
                  policyKey: "companyStamp" as const,
                  hasAsset: brandingQuery.data?.hasStamp ?? false,
                  versionTag: brandingQuery.data?.expectedVersion ?? 1,
                  wide: false,
                },
              ] as const
            ).map((asset) => {
              const isUploading =
                brandingUploadMutation.isPending &&
                brandingUploadMutation.variables?.slot === asset.slot;
              const isRemoving =
                brandingRemoveMutation.isPending &&
                brandingRemoveMutation.variables === asset.slot;
              return (
                <div
                  key={asset.slot}
                  className="border-t border-border pt-3 first:border-t-0 first:pt-0 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold">{asset.title}</div>
                      <p className="text-xs text-muted-foreground">{asset.helper}</p>
                    </div>
                    {asset.hasAsset && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isRemoving || isUploading}
                        onClick={() => brandingRemoveMutation.mutate(asset.slot)}
                        className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                      >
                        <Trash2 className="mr-1 size-3.5" />
                        Remove
                      </Button>
                    )}
                  </div>
                  {asset.hasAsset && (
                    <div className="flex items-center justify-center rounded-md border border-border bg-white px-3 py-2">
                      <img
                        src={`/api/v1/admin/company-settings/branding/${asset.slot}?v=${asset.versionTag}`}
                        alt={asset.title}
                        className={asset.wide ? "max-h-24 w-full object-contain" : "max-h-16 object-contain"}
                      />
                    </div>
                  )}
                  <UploadDropzone
                    policyKey={asset.policyKey}
                    accept="image/png,image/jpeg,image/webp"
                    multiple={false}
                    uploading={isUploading}
                    serverError={slotErrors[asset.slot] ?? null}
                    onFilesSelected={(files) => {
                      const file = files[0];
                      if (file) {
                        brandingUploadMutation.mutate({ slot: asset.slot, file });
                      }
                    }}
                  />
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">PDF Appearance, Header Mode &amp; Quotation Policy</CardTitle>
          <CardDescription>
            Configure PDF theme style, section band color, letterhead header mode, parent pricing policy, and customer-visible columns. Markup % / Markup Amount and Miscellaneous stay strictly redacted.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 border-b border-border pb-4 md:grid-cols-3">
            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Header Mode
              </div>
              <div className="inline-flex w-full rounded-md border border-border bg-muted/40 p-1">
                {(
                  [
                    { value: "full_letterhead", label: "Full Letterhead Banner" },
                    { value: "logo_and_text", label: "Logo + Text Header" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setHeaderMode(opt.value)}
                    className={`flex-1 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      headerMode === opt.value
                        ? "bg-background text-foreground shadow-xs border border-border"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {headerMode === "full_letterhead" && !brandingQuery.data?.hasFullLetterhead && (
                <p className="text-xs text-muted-foreground">
                  Upload a Full Letterhead Banner above; Logo + Text stays as fallback until uploaded.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Default PDF Style
              </div>
              <div className="inline-flex w-full rounded-md border border-border bg-muted/40 p-1">
                {(
                  [
                    { value: "professional", label: "Professional (Detailed)" },
                    { value: "local", label: "Local (Compact)" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDefaultPdfTemplate(opt.value)}
                    className={`flex-1 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      defaultPdfTemplate === opt.value
                        ? "bg-background text-foreground shadow-xs border border-border"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Section Band Color (WCAG Contrast) &amp; Row Colors
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    onClick={() => setShowColorPreview((p) => !p)}
                  >
                    <Eye className="mr-1 size-3.5" />
                    {showColorPreview ? "Hide PDF Preview" : "Live PDF Preview"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      setSectionBandColor(DEFAULT_SECTION_BAND_COLOR);
                      setSubSectionBandColor(DEFAULT_SUB_SECTION_BAND_COLOR);
                      setTotalRowColor(DEFAULT_TOTAL_ROW_COLOR);
                    }}
                  >
                    <RotateCcw className="mr-1 size-3.5" />
                    Reset Defaults
                  </Button>
                </div>
              </div>

              <div className="space-y-2.5">
                {(
                  [
                    {
                      label: "Section Band Color",
                      pickerAria: "Section Band Color Picker",
                      hexAria: "Section Band Hex Color",
                      value: sectionBandColor,
                      normalized: normalizedHexBand,
                      onChange: setSectionBandColor,
                      ink: sectionBandContrastInk,
                      ratio: sectionBandContrastRatio,
                      sampleText: "A · HYDRANT SYSTEM",
                      swatches: ["#8B1E1E", "#E67E22", "#1E3A8A", "#0F766E", "#374151"],
                    },
                    {
                      label: "Sub-Section Band Color",
                      pickerAria: "Sub-Section Band Color Picker",
                      hexAria: "Sub-Section Band Hex Color",
                      value: subSectionBandColor,
                      normalized: normalizedHexSubBand,
                      onChange: setSubSectionBandColor,
                      ink: derivedPalette.subBandText,
                      ratio: subBandContrastRatio,
                      sampleText: "GI B-Class Pipe (Variant Group)",
                      swatches: ["#F1E4E4", "#FEF3C7", "#DBEAFE", "#CCFBF1", "#F3F4F6"],
                    },
                    {
                      label: "Total Row Color",
                      pickerAria: "Total Row Color Picker",
                      hexAria: "Total Row Hex Color",
                      value: totalRowColor,
                      normalized: normalizedHexTotalRow,
                      onChange: setTotalRowColor,
                      ink: derivedPalette.totalRowText,
                      ratio: totalRowContrastRatio,
                      sampleText: "TOTAL AMOUNT (A) / GRAND TOTAL",
                      swatches: ["#F6EDED", "#FFFBEB", "#EFF6FF", "#F0FDFA", "#F9FAFB"],
                    },
                  ] as const
                ).map((row) => (
                  <div key={row.label} className="space-y-1.5 rounded-md border border-border/80 p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium">{row.label}</span>
                      <div className="flex items-center gap-1">
                        {row.swatches.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            aria-label={`Select ${row.label} ${hex}`}
                            onClick={() => row.onChange(hex)}
                            style={{ backgroundColor: hex }}
                            className={`size-4 rounded-sm border ${
                              row.normalized === hex ? "border-foreground ring-1 ring-foreground" : "border-border"
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="color"
                        aria-label={row.pickerAria}
                        value={row.normalized}
                        onChange={(e) => row.onChange(e.target.value.toUpperCase())}
                        className="h-8 w-9 cursor-pointer rounded border border-border bg-background p-0.5"
                      />
                      <Input
                        aria-label={row.hexAria}
                        value={row.value}
                        onChange={(e) => row.onChange(e.target.value.toUpperCase())}
                        placeholder={DEFAULT_SECTION_BAND_COLOR}
                        className="h-8 w-26 font-mono text-xs uppercase"
                      />
                      <div
                        className="flex flex-1 min-w-[180px] items-center justify-between rounded border border-border px-2.5 py-1 text-xs font-semibold"
                        style={{ backgroundColor: row.normalized, color: row.ink }}
                      >
                        <span className="truncate">{row.sampleText}</span>
                        <span className="ml-2 shrink-0 font-mono text-[11px] opacity-90">
                          {row.ink} ({row.ratio.toFixed(2)}:1)
                        </span>
                      </div>
                    </div>
                    {row.ratio < 4.5 && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                        Low WCAG contrast ({row.ratio.toFixed(2)}:1 &lt; 4.5:1 AA). Adjust shade for clearer print readability.
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <div
                data-testid="derived-tints-strip"
                className="grid grid-cols-3 gap-1.5 pt-1 text-xs"
              >
                <div className="flex items-center gap-1.5 rounded border border-border px-2 py-1">
                  <span
                    className="size-3.5 shrink-0 rounded-xs border border-border"
                    style={{ backgroundColor: derivedPalette.bandBg }}
                  />
                  <span className="truncate text-muted-foreground">Section Band</span>
                </div>
                <div className="flex items-center gap-1.5 rounded border border-border px-2 py-1">
                  <span
                    className="size-3.5 shrink-0 rounded-xs border border-border"
                    style={{ backgroundColor: derivedPalette.subBandBg }}
                  />
                  <span className="truncate text-muted-foreground">Sub-Section</span>
                </div>
                <div className="flex items-center gap-1.5 rounded border border-border px-2 py-1">
                  <span
                    className="size-3.5 shrink-0 rounded-xs border border-border"
                    style={{ backgroundColor: derivedPalette.totalRowBg }}
                  />
                  <span className="truncate text-muted-foreground">Totals Row</span>
                </div>
              </div>
              {!hexColorValid && (
                <p className="text-xs text-destructive">Enter valid 6-digit hex colors (e.g. #8B1E1E).</p>
              )}
            </div>
          </div>

          {showColorPreview && (
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <LiveDocumentPreview
                template={defaultPdfTemplate}
                headerMode={headerMode}
                sectionBandColor={normalizedHexBand}
                subSectionBandColor={normalizedHexSubBand}
                totalRowColor={normalizedHexTotalRow}
                data={
                  {
                    quotationNumber: "QUO-PREVIEW-001",
                    revisionNumber: 1,
                    customerName: "Sample Industrial Client",
                    title: "Hydrant & Sprinkler Protection System",
                    currency: "INR",
                    validityDays: 7,
                    exclusions: "1. GST extra as applicable.",
                    deliveryTerms: "Ex-works within 2 weeks.",
                    paymentTerms: "50% advance, 50% against delivery.",
                    subtotal: "45000.00",
                    lineDiscountTotal: "0",
                    additionalDiscount: "0",
                    taxLabel: "GST @ 18%",
                    taxAmount: "8100.00",
                    roundingAdjustment: "0",
                    grandTotal: "53100.00",
                    preview: true,
                    pdfColumns,
                    titles,
                    labels,
                    showFooterBanner,
                    showSummaryCover,
                    showBrochurePage,
                    brochurePlacement,
                    repeatLetterheadMode,
                    repeatMetaBoxMode,
                    termsPlacement,
                    details: {
                      senderName: tradeName || legalName || "Fire Safety",
                      senderTagline: tagline || undefined,
                      senderAddress: addressLine || undefined,
                      senderGstin: gstin || undefined,
                      senderContact: [contactPhone, contactEmail].filter(Boolean).join(" | ") || undefined,
                      documentDate: "2026-12-23",
                    },
                    lines: [
                      {
                        section: "Hydrant System",
                        lineNumber: 1,
                        itemCode: "PIPE-100",
                        itemName: "GI B-Class Pipe 100 mm",
                        specification: "IS 1239 Heavy/Medium duty GI pipe.\nNominal Diameter: 100 mm",
                        familyId: "fam-preview-pipe",
                        familyCode: "GI_PIPE",
                        familyName: "GI B-Class Pipe",
                        familyScopeDescription: "Supply and installation of GI B-Class pipeline.",
                        groupVariantsInDocuments: true,
                        variantLabel: "100 mm",
                        brandName: "Jindal",
                        quantity: "20",
                        unitSymbol: "MTR",
                        unitRate: "1500.00",
                        supplyRate: "1000.00",
                        labourRate: "500.00",
                        miscellaneousRate: "0",
                        markupPercent: "0",
                        markupAmount: "0",
                        quotedUnitRate: "1500.00",
                        discountAmount: "0",
                        lineTotal: "30000.00",
                      },
                      {
                        section: "Hydrant System",
                        lineNumber: 2,
                        itemCode: "PIPE-80",
                        itemName: "GI B-Class Pipe 80 mm",
                        specification: "IS 1239 Heavy/Medium duty GI pipe.\nNominal Diameter: 80 mm",
                        familyId: "fam-preview-pipe",
                        familyCode: "GI_PIPE",
                        familyName: "GI B-Class Pipe",
                        familyScopeDescription: "Supply and installation of GI B-Class pipeline.",
                        groupVariantsInDocuments: true,
                        variantLabel: "80 mm",
                        brandName: "Jindal",
                        quantity: "15",
                        unitSymbol: "MTR",
                        unitRate: "1000.00",
                        supplyRate: "700.00",
                        labourRate: "300.00",
                        miscellaneousRate: "0",
                        markupPercent: "0",
                        markupAmount: "0",
                        quotedUnitRate: "1000.00",
                        discountAmount: "0",
                        lineTotal: "15000.00",
                      },
                    ],
                  } satisfies SharedDocumentData
                }
              />
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3 border-b border-border pb-4 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-6">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Quotation Parent Pricing Mode Policy
              </div>
              <div className="space-y-2">
                <label className="flex items-start gap-2.5 rounded-md border border-border px-3 py-2 cursor-pointer">
                  <Checkbox
                    checked={allowedModes.includes("lump_sum_parent")}
                    onCheckedChange={(c) => toggleAllowedMode("lump_sum_parent", Boolean(c))}
                  />
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium">Allow Lump-Sum on Parent</div>
                    <p className="text-xs text-muted-foreground">
                      Parent row carries the combined quoted price while bundled accessories stay zero-rated internally.
                    </p>
                  </div>
                </label>
                <label className="flex items-start gap-2.5 rounded-md border border-border px-3 py-2 cursor-pointer">
                  <Checkbox
                    checked={allowedModes.includes("rollup_children")}
                    onCheckedChange={(c) => toggleAllowedMode("rollup_children", Boolean(c))}
                  />
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium">Allow Rollup from Children</div>
                    <p className="text-xs text-muted-foreground">
                      Bundled accessory totals roll up automatically into the customer-facing parent rate and amount.
                    </p>
                  </div>
                </label>
              </div>
              <div className="space-y-1.5 pt-1">
                <Label className="text-xs font-semibold">Default Parent Mode for New Quotations</Label>
                <Select
                  value={defaultMode}
                  onValueChange={(val) => setDefaultMode(val as QuotationParentPricingMode)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {allowedModes.includes("rollup_children") && (
                      <SelectItem value="rollup_children">Rollup from Children</SelectItem>
                    )}
                    {allowedModes.includes("lump_sum_parent") && (
                      <SelectItem value="lump_sum_parent">Lump-Sum on Parent</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 pt-1">
                <Label className="text-xs font-semibold">Default Markup Basis for New Quotations</Label>
                <Select
                  value={defaultMarkupBasis}
                  onValueChange={(val) => setDefaultMarkupBasis(val as MarkupBasis)}
                >
                  <SelectTrigger className="h-9 text-xs" aria-label="Default Markup Basis">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="supply_and_labour">Supply + Labour</SelectItem>
                    <SelectItem value="supply_only">Supply Rate Only</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Snapshotted onto each quotation revision at creation so later setting changes never alter existing quotes.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Customer Quotation PDF Columns &amp; Signatory
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    { key: "showMakeModel", label: "Make / Model" },
                    { key: "showSupplyRate", label: "Supply Rate" },
                    { key: "showLabourRate", label: "Labour Rate" },
                    { key: "showUnitRate", label: "Unit Rate (All-Inclusive)" },
                    { key: "showAmount", label: "Amount" },
                    { key: "showSectionTotals", label: "Section Totals" },
                    { key: "showSignatureAndStamp", label: "Show Signature & Stamp on Generated PDFs" },
                  ] as const
                ).map((col) => (
                  <label
                    key={col.key}
                    className={`flex items-center gap-2.5 rounded-md border border-border px-3 py-2 cursor-pointer ${
                      col.key === "showSignatureAndStamp" ? "sm:col-span-2" : ""
                    }`}
                  >
                    <Checkbox
                      checked={pdfColumns[col.key]}
                      onCheckedChange={(c) =>
                        setPdfColumns((prev) => ({ ...prev, [col.key]: Boolean(c) }))
                      }
                    />
                    <span className="text-xs font-medium">{col.label}</span>
                  </label>
                ))}
                <label className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2 cursor-pointer sm:col-span-2">
                  <Checkbox
                    checked={showFooterBanner}
                    onCheckedChange={(c) => setShowFooterBanner(Boolean(c))}
                  />
                  <span className="text-xs font-medium">
                    Show Footer Banner on Generated PDFs
                  </span>
                </label>
              </div>
              {missingCommercialColumnError && (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">
                    Enable at least one of Unit Rate, Amount, Supply Rate, or Labour Rate when Section Totals are shown.
                  </AlertDescription>
                </Alert>
              )}
            </div>
          </div>

          <div className="rounded-md border border-border bg-muted/30 px-3 py-2 space-y-1.5">
            <div className="text-xs font-semibold text-muted-foreground">
              Customer Quotation PDF Column Preview Strip
            </div>
            <div className="overflow-x-auto">
              <div className="inline-flex min-w-full items-center divide-x divide-border rounded border border-border bg-background text-xs font-medium">
                {columnPreviewHeaders.map((header) => (
                  <div key={header} className="px-3 py-1.5 whitespace-nowrap">
                    {header}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="border-t border-border pt-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Layout, Brochure &amp; Repetition Controls
            </div>
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              <label className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2 cursor-pointer">
                <Checkbox
                  checked={showSummaryCover}
                  onCheckedChange={(c) => setShowSummaryCover(Boolean(c))}
                />
                <div className="space-y-0.5">
                  <div className="text-xs font-medium">Summary Cover Page</div>
                  <p className="text-xs text-muted-foreground">Executive section summary on Page 1</p>
                </div>
              </label>

              <label className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2 cursor-pointer">
                <Checkbox
                  checked={showBrochurePage}
                  onCheckedChange={(c) => setShowBrochurePage(Boolean(c))}
                />
                <div className="space-y-0.5">
                  <div className="text-xs font-medium">Include Brochure on BOQ/Quotation PDFs</div>
                  <p className="text-xs text-muted-foreground">Dedicated A4 cover or back page</p>
                </div>
              </label>

              <div className="space-y-1">
                <Label className="text-xs font-medium">Brochure Placement</Label>
                <Select
                  value={brochurePlacement}
                  onValueChange={(v) => setBrochurePlacement(v as BrochurePlacement)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="front_cover">Front Cover (Before Summary)</SelectItem>
                    <SelectItem value="back_page">Back Page (After Schedule)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium">Letterhead Repetition</Label>
                <Select
                  value={repeatLetterheadMode}
                  onValueChange={(v) => setRepeatLetterheadMode(v as PdfRepeatMode)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="first_page_only">First Page Only</SelectItem>
                    <SelectItem value="every_page">Every Page</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium">Metadata Box Repetition</Label>
                <Select
                  value={repeatMetaBoxMode}
                  onValueChange={(v) => setRepeatMetaBoxMode(v as PdfRepeatMode)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="first_page_only">First Page Only</SelectItem>
                    <SelectItem value="every_page">Every Page</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium">Terms &amp; Signatory Placement</Label>
                <Select
                  value={termsPlacement}
                  onValueChange={(v) => setTermsPlacement(v as PdfTermsPlacement)}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="after_summary">Page 1 — Under Summary</SelectItem>
                    <SelectItem value="end_of_boq">Last Page — End of BOQ</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <div className="border-t border-border pt-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Document Titles &amp; Column Labels
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-medium">Summary Page Title</Label>
                <Input
                  value={titles.summaryPageTitle}
                  onChange={(e) => setTitles((p) => ({ ...p, summaryPageTitle: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium">Summary Section Heading</Label>
                <Input
                  value={titles.summarySectionHeading}
                  onChange={(e) => setTitles((p) => ({ ...p, summarySectionHeading: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium">Detail Page Title</Label>
                <Input
                  value={titles.detailPageTitle}
                  onChange={(e) => setTitles((p) => ({ ...p, detailPageTitle: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium">Detail Section Heading</Label>
                <Input
                  value={titles.detailSectionHeading}
                  onChange={(e) => setTitles((p) => ({ ...p, detailSectionHeading: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium">Rate Column Label</Label>
                <Input
                  value={labels.rateColumnLabel}
                  onChange={(e) => setLabels((p) => ({ ...p, rateColumnLabel: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium">Amount Column Label</Label>
                <Input
                  value={labels.amountColumnLabel}
                  onChange={(e) => setLabels((p) => ({ ...p, amountColumnLabel: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs font-medium">Subtotal Row Label</Label>
                <Input
                  value={labels.subtotalRowLabel}
                  onChange={(e) => setLabels((p) => ({ ...p, subtotalRowLabel: e.target.value }))}
                  className="h-9 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              disabled={saveDocumentBrandingMutation.isPending || missingCommercialColumnError || !hexColorValid}
              onClick={() => saveDocumentBrandingMutation.mutate()}
            >
              {saveDocumentBrandingMutation.isPending && (
                <Loader2 className="mr-1.5 size-4 animate-spin" />
              )}
              Save Document &amp; Quotation Policy
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
