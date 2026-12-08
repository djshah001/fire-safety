import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building, Loader2, ShieldCheck, Upload } from "lucide-react";
import { toast } from "sonner";

import {
  companySettingsQuery,
  employeesQuery,
  updateCompanySettings,
  uploadCompanyLogo,
} from "@/api/admin";
import { getApiErrorMessage } from "@/api/client";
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

  const logoMutation = useMutation({
    mutationFn: (file: File) => uploadCompanyLogo(file),
    onSuccess: () => {
      toast.success("Company PDF logo updated.");
      void queryClient.invalidateQueries({ queryKey: ["admin", "company-settings"] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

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
            <CardTitle className="text-base">Company Letterhead Logo</CardTitle>
            <CardDescription>PNG or JPEG up to 256 KiB rendered on official commercial PDFs.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {settingsQuery.data?.logoStorageName ? (
              <div className="flex items-center justify-center rounded-lg border bg-white p-4">
                <img
                  src={`/api/v1/admin/company-settings/logo?v=${settingsQuery.data.rowVersion}`}
                  alt="Company logo"
                  className="max-h-24 object-contain"
                />
              </div>
            ) : (
              <div className="flex h-24 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
                No logo uploaded yet
              </div>
            )}
            <Label className="block">
              <span className="sr-only">Upload Logo</span>
              <div className="flex items-center gap-2">
                <Input
                  type="file"
                  accept="image/png,image/jpeg"
                  disabled={logoMutation.isPending}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) logoMutation.mutate(file);
                  }}
                />
                {logoMutation.isPending && <Upload className="size-4 animate-pulse" />}
              </div>
            </Label>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
