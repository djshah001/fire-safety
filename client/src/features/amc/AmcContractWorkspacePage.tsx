import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarCheck2,
  CheckCircle2,
  ExternalLink,
  FileText,
  Flame,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Target,
  Wrench,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  activateAmcContract,
  addAmcAsset,
  amcContractDetailQuery,
  amcLookupsQuery,
  amcVisitPdfUrl,
  amcVisitPhotoUrl,
  assignAmcTicket,
  assignAmcVisit,
  closeAmcTicket,
  completeAmcVisit,
  consumeAmcSpare,
  createAmcRenewalLead,
  createAmcTicket,
  createInvoiceFromAmcSchedule,
  renewAmcContract,
  resolveAmcTicket,
  verifyAmcVisit,
  type AmcAssetCategory,
  type AmcBillingSchedule,
  type AmcTicketItem,
  type AmcTicketPriority,
  type AmcVisitChecklistResult,
  type AmcVisitItem,
} from '@/api/amc';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import { MutationRetryAlert } from '@/components/feedback/MutationRetryAlert';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import {
  amcPriorityTone,
  amcStatusTone,
  daysUntilDate,
  formatAmcInr,
  formatAmcLabel,
} from './amcFormat';

export function AmcContractWorkspacePage() {
  const { contractId = '' } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();

  const currentTab = params.get('tab') ?? 'assets';
  const setTab = (tab: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', tab);
    setParams(next, { replace: true });
  };

  const userQuery = useQuery(currentUserQuery);
  const perms = userQuery.data?.permissions ?? [];
  const isAdmin = perms.includes('system.access.all');
  const canManageContract = isAdmin || perms.includes('amc.contract.manage');
  const canExecuteVisit = isAdmin || perms.includes('amc.visit.execute');
  const canVerifyVisit = isAdmin || perms.includes('amc.visit.verify');
  const canManageTicket = isAdmin || perms.includes('amc.ticket.manage');
  const canConsumeSpares = isAdmin || perms.includes('amc.spares.consume');
  const canInvoice = isAdmin || perms.includes('finance.invoice.manage');

  const contractQuery = useQuery(amcContractDetailQuery(contractId));
  const lookupsQuery = useQuery(amcLookupsQuery());
  const contract = contractQuery.data;

  // Dialog / Sheet States
  const [addAssetOpen, setAddAssetOpen] = useState(false);
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] =
    useState<AmcAssetCategory>('extinguishers');
  const [assetItemId, setAssetItemId] = useState('none');
  const [assetBrandMake, setAssetBrandMake] = useState('');
  const [assetSerial, setAssetSerial] = useState('');
  const [assetLocation, setAssetLocation] = useState('');
  const [assetQty, setAssetQty] = useState('1');
  const [assetRefillDate, setAssetRefillDate] = useState('');

  const [renewOpen, setRenewOpen] = useState(false);
  const [renewValue, setRenewValue] = useState('');

  const [assignVisitTarget, setAssignVisitTarget] =
    useState<AmcVisitItem | null>(null);
  const [assignTechId, setAssignTechId] = useState('');

  const [completeVisitTarget, setCompleteVisitTarget] =
    useState<AmcVisitItem | null>(null);
  const [visitTemplateId, setVisitTemplateId] = useState('none');
  const [visitChecklist, setVisitChecklist] = useState<
    AmcVisitChecklistResult[]
  >([]);
  const [visitFindings, setVisitFindings] = useState('');
  const [visitSignatory, setVisitSignatory] = useState('');
  const [visitClientRemarks, setVisitClientRemarks] = useState('');
  const [visitPhotos, setVisitPhotos] = useState<File[]>([]);

  const [logTicketOpen, setLogTicketOpen] = useState(false);
  const [ticketAssetId, setTicketAssetId] = useState('none');
  const [ticketPriority, setTicketPriority] =
    useState<AmcTicketPriority>('high');
  const [ticketReporter, setTicketReporter] = useState('');
  const [ticketIssue, setTicketIssue] = useState('');

  const [resolveTicketTarget, setResolveTicketTarget] =
    useState<AmcTicketItem | null>(null);
  const [ticketRootCause, setTicketRootCause] = useState('');
  const [ticketResolution, setTicketResolution] = useState('');
  const [ticketSignatory, setTicketSignatory] = useState('');

  // Inline Spares Consumption State (used inside Complete Visit Sheet or Resolve Ticket Sheet)
  const [spareWarehouseId, setSpareWarehouseId] = useState('');
  const [spareItemId, setSpareItemId] = useState('');
  const [spareQty, setSpareQty] = useState('1');
  const [spareRate, setSpareRate] = useState('');

  // Invoice generation dialog
  const [invoiceScheduleTarget, setInvoiceScheduleTarget] =
    useState<AmcBillingSchedule | null>(null);
  const [invoiceTaxPct, setInvoiceTaxPct] = useState('18.00');
  const [invoiceTaxLabel, setInvoiceTaxLabel] = useState(
    'GST 18% (CGST 9% + SGST 9%)',
  );
  const [invoiceHsn, setInvoiceHsn] = useState('998719');

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['amc'] });
  };

  const activateMutation = useMutation({
    mutationFn: () => activateAmcContract(contract!.id, contract!.rowVersion),
    onSuccess: (updated) => {
      invalidateAll();
      toast.success(
        `Activated ${updated.amcNumber}: generated ${updated.visits.length} PM visit(s) and ${updated.billingSchedules.length} billing installment(s).`,
      );
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not activate AMC contract.')),
  });

  const renewMutation = useMutation({
    mutationFn: () =>
      renewAmcContract(
        contract!.id,
        renewValue.trim() ? { contractValue: renewValue.trim() } : {},
      ),
    onSuccess: (next) => {
      invalidateAll();
      toast.success(`Created renewal draft ${next.amcNumber}.`);
      setRenewOpen(false);
      navigate(`/amc/contracts/${next.id}`);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not renew AMC contract.')),
  });

  const renewalLeadMutation = useMutation({
    mutationFn: () => createAmcRenewalLead(contract!.id),
    onSuccess: (lead) => {
      toast.success(`Created CRM Renewal Lead ${lead.leadNumber}.`);
      navigate(`/crm/leads?selectedId=${lead.id}`);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not create CRM renewal lead.')),
  });

  const addAssetMutation = useMutation({
    mutationFn: () =>
      addAmcAsset(contract!.id, {
        itemId: assetItemId === 'none' ? null : assetItemId,
        assetName,
        assetCategory,
        brandMake: assetBrandMake.trim() || null,
        modelSerialNo: assetSerial.trim() || null,
        locationTag: assetLocation.trim() || null,
        quantity: Number(assetQty) || 1,
        nextRefillOrHydrotestDate: assetRefillDate || null,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('Installed asset added.');
      setAddAssetOpen(false);
      setAssetName('');
      setAssetSerial('');
      setAssetLocation('');
      setAssetRefillDate('');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not add asset.')),
  });

  const assignVisitMutation = useMutation({
    mutationFn: () =>
      assignAmcVisit(assignVisitTarget!.id, {
        assignedTechnicianUserId: assignTechId,
        expectedVersion: assignVisitTarget!.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('Technician assigned to PM visit.');
      setAssignVisitTarget(null);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not assign technician.')),
  });

  const completeVisitMutation = useMutation({
    mutationFn: () =>
      completeAmcVisit(completeVisitTarget!.id, {
        checklistTemplateId: visitTemplateId === 'none' ? null : visitTemplateId,
        checklistResults: visitChecklist,
        findingsSummary: visitFindings,
        clientSignatoryName: visitSignatory,
        clientRemarks: visitClientRemarks.trim() || null,
        expectedVersion: completeVisitTarget!.rowVersion,
        photos: visitPhotos,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('PM visit completed and awaiting verification.');
      setCompleteVisitTarget(null);
      setVisitPhotos([]);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not complete PM visit.')),
  });

  const verifyVisitMutation = useMutation({
    mutationFn: (v: AmcVisitItem) => verifyAmcVisit(v.id, v.rowVersion),
    onSuccess: (v) => {
      invalidateAll();
      toast.success(`Verified ${v.visitNumber} & generated service report PDF.`);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not verify PM visit.')),
  });

  const logTicketMutation = useMutation({
    mutationFn: () =>
      createAmcTicket({
        amcContractId: contract!.id,
        assetId: ticketAssetId === 'none' ? null : ticketAssetId,
        priority: ticketPriority,
        reportedByName: ticketReporter,
        issueDescription: ticketIssue,
      }),
    onSuccess: (t) => {
      invalidateAll();
      toast.success(`Logged ticket ${t.ticketNumber}.`);
      setLogTicketOpen(false);
      setTicketReporter('');
      setTicketIssue('');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not create ticket.')),
  });

  const assignTicketMutation = useMutation({
    mutationFn: (input: { ticket: AmcTicketItem; techId: string }) =>
      assignAmcTicket(input.ticket.id, {
        assignedTechnicianUserId: input.techId,
        expectedVersion: input.ticket.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('Technician assigned to breakdown ticket.');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not assign ticket.')),
  });

  const resolveTicketMutation = useMutation({
    mutationFn: () =>
      resolveAmcTicket(resolveTicketTarget!.id, {
        rootCause: ticketRootCause,
        resolutionNotes: ticketResolution,
        clientSignatoryName: ticketSignatory.trim() || null,
        expectedVersion: resolveTicketTarget!.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('Ticket marked resolved.');
      setResolveTicketTarget(null);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not resolve ticket.')),
  });

  const closeTicketMutation = useMutation({
    mutationFn: (t: AmcTicketItem) => closeAmcTicket(t.id, t.rowVersion),
    onSuccess: (t) => {
      invalidateAll();
      toast.success(`Closed ticket ${t.ticketNumber}.`);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not close ticket.')),
  });

  const consumeSpareMutation = useMutation({
    mutationFn: (target: { visitId?: string; ticketId?: string }) =>
      consumeAmcSpare({
        amcContractId: contract!.id,
        ...target,
        warehouseId: spareWarehouseId,
        itemId: spareItemId,
        quantity: spareQty,
        ...(spareRate.trim() ? { unitRate: spareRate.trim() } : {}),
      }),
    onSuccess: (c) => {
      invalidateAll();
      toast.success(
        c.isBillable
          ? 'Spare consumed from warehouse and flagged Ready for Invoicing (Non-Comprehensive).'
          : 'Spare consumed from warehouse (Covered under Comprehensive AMC).',
      );
      setSpareQty('1');
      setSpareRate('');
    },
    onError: (err) =>
      toast.error(
        getApiErrorMessage(err, 'Could not consume spare part from stock.'),
      ),
  });

  const generateInvoiceMutation = useMutation({
    mutationFn: () =>
      createInvoiceFromAmcSchedule(invoiceScheduleTarget!.id, {
        taxPercent: invoiceTaxPct,
        taxLabel: Number(invoiceTaxPct) > 0 ? invoiceTaxLabel.trim() : null,
        hsnSacCode: invoiceHsn.trim() || null,
        includeUnbilledSpares: true,
      }),
    onSuccess: (inv) => {
      invalidateAll();
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      toast.success(`Draft invoice ${inv.invoiceNumber} created.`);
      setInvoiceScheduleTarget(null);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not create invoice.')),
  });

  if (contractQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }

  if (contractQuery.isError || !contract) {
    return (
      <Alert variant="destructive">
        <AlertTitle className="text-xs font-semibold">
          Cannot open AMC contract
        </AlertTitle>
        <AlertDescription className="text-xs">
          {getApiErrorMessage(
            contractQuery.error,
            'AMC contract not found or outside your assigned scope.',
          )}
        </AlertDescription>
      </Alert>
    );
  }

  const remainingDays = daysUntilDate(contract.endDate);
  const templates = lookupsQuery.data?.checklistTemplates ?? [];
  const usersList = lookupsQuery.data?.users ?? [];
  const warehousesList = (lookupsQuery.data?.warehouses ?? []).filter(
    (w) => w.warehouseType !== 'project_site_store',
  );
  const itemsList = lookupsQuery.data?.items ?? [];

  const openCompleteVisit = (v: AmcVisitItem) => {
    setCompleteVisitTarget(v);
    const tplId = v.checklistTemplateId ?? 'none';
    setVisitTemplateId(tplId);
    if (v.checklistResultsJson && v.checklistResultsJson.length > 0) {
      setVisitChecklist(v.checklistResultsJson);
    } else if (tplId !== 'none') {
      const tpl = templates.find((t) => t.id === tplId);
      setVisitChecklist(
        (tpl?.items ?? []).map((item) => ({
          itemKey: item.itemKey,
          title: item.title,
          status: 'pass',
          remarks: '',
        })),
      );
    } else {
      setVisitChecklist([
        {
          itemKey: 'general_safety_check',
          title: 'Visual System Readiness & Pressure Gauge Check',
          status: 'pass',
          remarks: '',
        },
      ]);
    }
    setVisitFindings(v.findingsSummary ?? '');
    setVisitSignatory(v.clientSignatoryName ?? '');
    setVisitClientRemarks(v.clientRemarks ?? '');
    setVisitPhotos([]);
  };

  const renderSpareConsumerBox = (target: {
    visitId?: string;
    ticketId?: string;
  }) => {
    if (!canConsumeSpares || contract.status !== 'active') return null;
    return (
      <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <Package className="size-3.5 text-primary" />
            Consume Spare Parts from Warehouse
          </p>
          <Badge variant="outline" className="text-[10px]">
            {contract.contractType === 'non_comprehensive'
              ? 'Billable Extra'
              : 'Covered under AMC'}
          </Badge>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Select value={spareWarehouseId} onValueChange={setSpareWarehouseId}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Main warehouse..." />
            </SelectTrigger>
            <SelectContent>
              {warehousesList.map((w) => (
                <SelectItem key={w.id} value={w.id} className="text-xs">
                  {w.code} — {w.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={spareItemId} onValueChange={setSpareItemId}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Spare part item..." />
            </SelectTrigger>
            <SelectContent>
              {itemsList.map((it) => (
                <SelectItem key={it.id} value={it.id} className="text-xs">
                  {it.code} — {it.name} ({it.unitSymbol})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Input
            className="h-8 text-xs font-mono"
            placeholder="Qty"
            value={spareQty}
            onChange={(e) => setSpareQty(e.target.value)}
          />
          <Input
            className="h-8 text-xs font-mono"
            placeholder="Unit rate override (optional)"
            value={spareRate}
            onChange={(e) => setSpareRate(e.target.value)}
          />
        </div>

        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-8 w-full text-xs"
          disabled={
            consumeSpareMutation.isPending || !spareWarehouseId || !spareItemId
          }
          onClick={() => consumeSpareMutation.mutate(target)}
        >
          {consumeSpareMutation.isPending && (
            <Loader2 className="mr-1.5 size-3.5 animate-spin" />
          )}
          Deduct Spare & Record Consumption
        </Button>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="mb-2 -ml-2 h-8 gap-1.5 text-xs text-muted-foreground"
        >
          <Link to="/amc/contracts">
            <ArrowLeft className="size-3.5" />
            All AMC Contracts
          </Link>
        </Button>

        <Card>
          <CardHeader className="pb-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Flame className="size-5 text-primary" />
                  <h1 className="font-mono text-lg font-bold tracking-tight">
                    {contract.amcNumber}
                  </h1>
                  <Badge variant="secondary" className="text-xs">
                    {formatAmcLabel(contract.contractType)}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={cn(
                      'text-xs font-medium',
                      amcStatusTone[contract.status] ?? '',
                    )}
                  >
                    {formatAmcLabel(contract.status)}
                  </Badge>
                  {contract.status === 'active' && remainingDays <= 60 && (
                    <Badge
                      variant="outline"
                      className={cn(
                        'font-mono text-[11px]',
                        remainingDays <= 30
                          ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                      )}
                    >
                      {remainingDays < 0
                        ? `Expired ${Math.abs(remainingDays)}d ago`
                        : `Expires in ${remainingDays}d`}
                    </Badge>
                  )}
                </div>
                <p className="text-sm font-medium">
                  {contract.customerDisplayName} — {contract.siteName}
                </p>
                <p className="text-xs text-muted-foreground">
                  {contract.siteAddress} · Term{' '}
                  <span className="font-mono">
                    {contract.startDate} → {contract.endDate}
                  </span>{' '}
                  · Value{' '}
                  <span className="font-mono font-semibold text-foreground">
                    {formatAmcInr(contract.contractValue)}
                  </span>
                </p>
              </div>

              {canManageContract && (
                <div className="flex flex-wrap items-center gap-2">
                  {contract.status === 'draft' && (
                    <Button
                      size="sm"
                      className="h-9 gap-1.5 text-xs"
                      disabled={activateMutation.isPending}
                      onClick={() => activateMutation.mutate()}
                    >
                      {activateMutation.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="size-3.5" />
                      )}
                      Activate AMC & Generate Schedules
                    </Button>
                  )}

                  {(contract.status === 'active' ||
                    contract.status === 'expired') && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 gap-1.5 text-xs"
                        onClick={() => {
                          setRenewValue(contract.contractValue);
                          setRenewOpen(true);
                        }}
                      >
                        <RefreshCw className="size-3.5" />
                        Renew AMC
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-9 gap-1.5 text-xs"
                        disabled={renewalLeadMutation.isPending}
                        onClick={() => renewalLeadMutation.mutate()}
                      >
                        {renewalLeadMutation.isPending ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Target className="size-3.5" />
                        )}
                        Create Renewal Lead
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          </CardHeader>
        </Card>
      </div>

      <Tabs value={currentTab} onValueChange={setTab} className="space-y-4">
        <div className="overflow-x-auto border-b">
          <TabsList className="h-10 w-max justify-start gap-1 bg-transparent p-0">
            {[
              {
                value: 'assets',
                label: `Installed Assets (${contract.assets.length})`,
              },
              {
                value: 'visits',
                label: `PM Visits (${contract.visits.length})`,
              },
              {
                value: 'tickets',
                label: `Breakdown Tickets (${contract.tickets.length})`,
              },
              {
                value: 'billing',
                label: `Billing & Spares (${contract.billingSchedules.length})`,
              },
            ].map((t) => (
              <TabsTrigger
                key={t.value}
                value={t.value}
                className="rounded-none border-b-2 border-transparent px-3.5 py-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-semibold"
              >
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        {/* 1. Installed Assets */}
        <TabsContent value="assets" className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold">Covered Site Equipment</h2>
              <p className="text-xs text-muted-foreground">
                Track serial numbers, warranty end dates, and extinguisher refill
                / hydro-test due dates.
              </p>
            </div>
            {canManageContract &&
              contract.status !== 'cancelled' &&
              contract.status !== 'renewed' && (
                <Button
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => setAddAssetOpen(true)}
                >
                  <Plus className="size-3.5" />
                  Add Asset
                </Button>
              )}
          </div>

          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Asset / Equipment</TableHead>
                    <TableHead className="text-xs">Category</TableHead>
                    <TableHead className="text-xs">Make / Serial</TableHead>
                    <TableHead className="text-xs">Location Tag</TableHead>
                    <TableHead className="text-right text-xs">Qty</TableHead>
                    <TableHead className="text-xs">Refill / Hydro Due</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contract.assets.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="py-8 text-center text-xs text-muted-foreground"
                      >
                        No assets added yet. Add at least one covered asset
                        before activating.
                      </TableCell>
                    </TableRow>
                  ) : (
                    contract.assets.map((asset) => {
                      const refillDays = asset.nextRefillOrHydrotestDate
                        ? daysUntilDate(asset.nextRefillOrHydrotestDate)
                        : null;
                      return (
                        <TableRow key={asset.id}>
                          <TableCell className="text-xs font-medium">
                            {asset.assetName}
                            {asset.itemCode && (
                              <p className="font-mono text-[11px] text-muted-foreground">
                                {asset.itemCode}
                              </p>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            <Badge variant="outline" className="text-[11px]">
                              {formatAmcLabel(asset.assetCategory)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {[asset.brandMake, asset.modelSerialNo]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </TableCell>
                          <TableCell className="text-xs">
                            {asset.locationTag || '—'}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {Number(asset.quantity).toFixed(2)}
                          </TableCell>
                          <TableCell className="font-mono text-xs tabular-nums">
                            {asset.nextRefillOrHydrotestDate ? (
                              <span
                                className={cn(
                                  refillDays !== null && refillDays <= 30
                                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                                    : '',
                                )}
                              >
                                {asset.nextRefillOrHydrotestDate}
                              </span>
                            ) : (
                              '—'
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 2. PM Visits */}
        <TabsContent value="visits" className="space-y-3">
          <div>
            <h2 className="text-sm font-semibold">
              Preventive Maintenance (PM) Visits
            </h2>
            <p className="text-xs text-muted-foreground">
              Execute inspections on-site and independently verify completed
              visits to generate signed AMC Service Report PDFs.
            </p>
          </div>

          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Visit #</TableHead>
                    <TableHead className="text-xs">Scheduled / Actual</TableHead>
                    <TableHead className="text-xs">Technician</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-right text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contract.visits.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={5}
                        className="py-8 text-center text-xs text-muted-foreground"
                      >
                        Activate this draft AMC contract to auto-generate PM
                        visits.
                      </TableCell>
                    </TableRow>
                  ) : (
                    contract.visits.map((v) => (
                      <TableRow key={v.id}>
                        <TableCell className="font-mono text-xs font-semibold">
                          {v.visitNumber}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {v.scheduledDate}
                          {v.actualVisitDate && (
                            <span className="block text-[11px] text-muted-foreground">
                              Done {v.actualVisitDate}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          {v.technicianName || 'Unassigned'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[11px]',
                              amcStatusTone[v.status] ?? '',
                            )}
                          >
                            {formatAmcLabel(v.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {canExecuteVisit &&
                              (v.status === 'scheduled' ||
                                v.status === 'in_progress' ||
                                v.status === 'missed') && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() => {
                                      setAssignVisitTarget(v);
                                      setAssignTechId(
                                        v.assignedTechnicianUserId ?? '',
                                      );
                                    }}
                                  >
                                    Assign
                                  </Button>
                                  <Button
                                    size="sm"
                                    className="h-7 px-2.5 text-[11px]"
                                    onClick={() => openCompleteVisit(v)}
                                  >
                                    Complete Visit
                                  </Button>
                                </>
                              )}

                            {canVerifyVisit && v.status === 'completed' && (
                              <Button
                                size="sm"
                                className="h-7 gap-1 px-2.5 text-[11px]"
                                disabled={verifyVisitMutation.isPending}
                                onClick={() => verifyVisitMutation.mutate(v)}
                              >
                                <ShieldCheck className="size-3" />
                                Verify & Generate PDF
                              </Button>
                            )}

                            {v.hasPdf && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    asChild
                                    size="sm"
                                    variant="secondary"
                                    className="h-7 gap-1 px-2 text-[11px]"
                                  >
                                    <a
                                      href={amcVisitPdfUrl(v.id)}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      <ExternalLink className="size-3" />
                                      Report PDF
                                    </a>
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  Download signed Service Report PDF
                                </TooltipContent>
                              </Tooltip>
                            )}
                            {v.photos.map((photo) => (
                              <Button
                                key={photo.index}
                                asChild
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-[11px]"
                              >
                                <a
                                  href={amcVisitPhotoUrl(v.id, photo.index)}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Photo {photo.index + 1}
                                </a>
                              </Button>
                            ))}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 3. Breakdown Tickets */}
        <TabsContent value="tickets" className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold">
                Breakdown & Complaint Tickets
              </h2>
              <p className="text-xs text-muted-foreground">
                Log emergency calls, assign technicians, consume spares, and
                record client sign-off.
              </p>
            </div>
            {canManageTicket && contract.status !== 'cancelled' && (
              <Button
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setLogTicketOpen(true)}
              >
                <Plus className="size-3.5" />
                Log Ticket
              </Button>
            )}
          </div>

          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Ticket #</TableHead>
                    <TableHead className="text-xs">Issue / Asset</TableHead>
                    <TableHead className="text-xs">Priority</TableHead>
                    <TableHead className="text-xs">Technician</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-right text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contract.tickets.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="py-8 text-center text-xs text-muted-foreground"
                      >
                        No breakdown tickets logged on this AMC.
                      </TableCell>
                    </TableRow>
                  ) : (
                    contract.tickets.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell className="font-mono text-xs font-semibold">
                          {t.ticketNumber}
                        </TableCell>
                        <TableCell className="max-w-xs text-xs">
                          <p className="font-medium">{t.issueDescription}</p>
                          <p className="text-[11px] text-muted-foreground">
                            By {t.reportedByName}
                            {t.assetName ? ` · ${t.assetName}` : ''}
                          </p>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[11px]',
                              amcPriorityTone[t.priority] ?? '',
                            )}
                          >
                            {formatAmcLabel(t.priority)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">
                          {t.technicianName || 'Unassigned'}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[11px]',
                              amcStatusTone[t.status] ?? '',
                            )}
                          >
                            {formatAmcLabel(t.status)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {canManageTicket &&
                              t.status === 'open' &&
                              usersList.length > 0 && (
                                <Select
                                  onValueChange={(techId) =>
                                    assignTicketMutation.mutate({
                                      ticket: t,
                                      techId,
                                    })
                                  }
                                >
                                  <SelectTrigger className="h-7 w-32 text-[11px]">
                                    <SelectValue placeholder="Assign..." />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {usersList.map((u) => (
                                      <SelectItem
                                        key={u.id}
                                        value={u.id}
                                        className="text-xs"
                                      >
                                        {u.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}

                            {canManageTicket &&
                              (t.status === 'open' ||
                                t.status === 'assigned' ||
                                t.status === 'in_progress') && (
                                <Button
                                  size="sm"
                                  className="h-7 gap-1 px-2.5 text-[11px]"
                                  onClick={() => {
                                    setResolveTicketTarget(t);
                                    setTicketRootCause(t.rootCause ?? '');
                                    setTicketResolution(
                                      t.resolutionNotes ?? '',
                                    );
                                    setTicketSignatory(
                                      t.clientSignatoryName ?? '',
                                    );
                                  }}
                                >
                                  <Wrench className="size-3" />
                                  Resolve & Log Spares
                                </Button>
                              )}

                            {canManageTicket && t.status === 'resolved' && (
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-7 px-2.5 text-[11px]"
                                disabled={closeTicketMutation.isPending}
                                onClick={() => closeTicketMutation.mutate(t)}
                              >
                                Close Ticket
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 4. Billing & Spares */}
        <TabsContent value="billing" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <FileText className="size-4 text-primary" />
                AMC Installment Billing Schedule
              </CardTitle>
              <CardDescription className="text-xs">
                Due installments and any unbilled non-comprehensive spare parts
                combine cleanly into Phase 9 Customer Invoices.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Installment #</TableHead>
                    <TableHead className="text-xs">Due Date</TableHead>
                    <TableHead className="text-right text-xs">Amount</TableHead>
                    <TableHead className="text-xs">Billing Status</TableHead>
                    <TableHead className="text-right text-xs">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contract.billingSchedules.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={5}
                        className="py-6 text-center text-xs text-muted-foreground"
                      >
                        Activate contract to generate billing installments.
                      </TableCell>
                    </TableRow>
                  ) : (
                    contract.billingSchedules.map((sched) => (
                      <TableRow key={sched.id}>
                        <TableCell className="font-mono text-xs font-semibold">
                          Installment #{sched.installmentNumber}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums">
                          {sched.dueDate}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                          {formatAmcInr(sched.amount)}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[11px]',
                              amcStatusTone[sched.billingStatus] ?? '',
                            )}
                          >
                            {formatAmcLabel(sched.billingStatus)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {sched.linkedInvoiceId ? (
                            <Button
                              asChild
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-[11px]"
                            >
                              <Link to="/finance/invoices">
                                <ExternalLink className="size-3" />
                                View Invoice
                              </Link>
                            </Button>
                          ) : canInvoice && contract.status === 'active' ? (
                            <Button
                              size="sm"
                              className="h-7 px-2.5 text-[11px]"
                              onClick={() => setInvoiceScheduleTarget(sched)}
                            >
                              Generate Invoice
                            </Button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">
                              —
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <Package className="size-4 text-primary" />
                Spare Parts Consumption Ledger
              </CardTitle>
              <CardDescription className="text-xs">
                Comprehensive contracts absorb spare costs internally;
                Non-Comprehensive spares are queued for customer invoicing.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Item</TableHead>
                    <TableHead className="text-xs">Warehouse</TableHead>
                    <TableHead className="text-right text-xs">Qty</TableHead>
                    <TableHead className="text-right text-xs">Unit Rate</TableHead>
                    <TableHead className="text-xs">Billing</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contract.spares.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={5}
                        className="py-6 text-center text-xs text-muted-foreground"
                      >
                        No spare parts consumed yet on PM visits or breakdown
                        tickets.
                      </TableCell>
                    </TableRow>
                  ) : (
                    contract.spares.map((sp) => (
                      <TableRow key={sp.id}>
                        <TableCell className="text-xs font-medium">
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {sp.itemCode}
                          </span>{' '}
                          {sp.itemName}
                        </TableCell>
                        <TableCell className="text-xs">
                          {sp.warehouseName}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {Number(sp.quantity).toFixed(2)} {sp.unitSymbol}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {formatAmcInr(sp.unitRate)}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[11px]',
                              amcStatusTone[sp.billingStatus] ?? '',
                            )}
                          >
                            {sp.isBillable
                              ? formatAmcLabel(sp.billingStatus)
                              : 'Covered (AMC)'}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Add Installed Asset Dialog */}
      <Dialog open={addAssetOpen} onOpenChange={setAddAssetOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Add Covered Site Equipment
            </DialogTitle>
            <DialogDescription className="text-xs">
              Register fire safety assets covered under {contract.amcNumber}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-1 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-semibold">Catalogue Item (Optional)</Label>
              <Select
                value={assetItemId}
                onValueChange={(v) => {
                  setAssetItemId(v);
                  const found = itemsList.find((i) => i.id === v);
                  if (found && !assetName) setAssetName(found.name);
                }}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none" className="text-xs">
                    Custom / Unlisted Equipment
                  </SelectItem>
                  {itemsList.map((i) => (
                    <SelectItem key={i.id} value={i.id} className="text-xs">
                      {i.code} — {i.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-semibold">Asset Name *</Label>
              <Input
                className="h-9 text-xs"
                placeholder="6kg ABC Fire Extinguisher"
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Category</Label>
              <Select
                value={assetCategory}
                onValueChange={(v) => setAssetCategory(v as AmcAssetCategory)}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="extinguishers" className="text-xs">
                    Extinguishers
                  </SelectItem>
                  <SelectItem value="fire_alarm" className="text-xs">
                    Fire Alarm
                  </SelectItem>
                  <SelectItem value="hydrant_piping" className="text-xs">
                    Hydrant Piping
                  </SelectItem>
                  <SelectItem value="sprinkler_system" className="text-xs">
                    Sprinkler System
                  </SelectItem>
                  <SelectItem value="fire_pump" className="text-xs">
                    Fire Pump
                  </SelectItem>
                  <SelectItem value="general" className="text-xs">
                    General
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Quantity</Label>
              <Input
                className="h-9 text-xs font-mono"
                value={assetQty}
                onChange={(e) => setAssetQty(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Brand / Make</Label>
              <Input
                className="h-9 text-xs"
                value={assetBrandMake}
                onChange={(e) => setAssetBrandMake(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Serial / Model No.</Label>
              <Input
                className="h-9 text-xs font-mono"
                value={assetSerial}
                onChange={(e) => setAssetSerial(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Location Tag</Label>
              <Input
                className="h-9 text-xs"
                placeholder="Floor 2 Stairwell"
                value={assetLocation}
                onChange={(e) => setAssetLocation(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Refill / Hydro-Test Due
              </Label>
              <Input
                type="date"
                className="h-9 text-xs font-mono"
                value={assetRefillDate}
                onChange={(e) => setAssetRefillDate(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setAddAssetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 text-xs"
              disabled={addAssetMutation.isPending || !assetName.trim()}
              onClick={() => addAssetMutation.mutate()}
            >
              Save Asset
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Renew AMC Dialog */}
      <Dialog open={renewOpen} onOpenChange={setRenewOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Renew {contract.amcNumber}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Creates a next-term draft AMC pre-filled with customer, site, and
              all active installed assets.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label className="text-xs font-semibold">
              Proposed Renewal Value (INR)
            </Label>
            <Input
              className="h-9 text-xs font-mono tabular-nums"
              value={renewValue}
              onChange={(e) => setRenewValue(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setRenewOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 text-xs"
              disabled={renewMutation.isPending}
              onClick={() => renewMutation.mutate()}
            >
              {renewMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Create Renewal Draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign PM Visit Technician Dialog */}
      <Dialog
        open={Boolean(assignVisitTarget)}
        onOpenChange={(o) => !o && setAssignVisitTarget(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Assign Technician ({assignVisitTarget?.visitNumber})
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-1">
            <Label className="text-xs font-semibold">Technician</Label>
            <Select value={assignTechId} onValueChange={setAssignTechId}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Choose technician..." />
              </SelectTrigger>
              <SelectContent>
                {usersList.map((u) => (
                  <SelectItem key={u.id} value={u.id} className="text-xs">
                    {u.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setAssignVisitTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 text-xs"
              disabled={assignVisitMutation.isPending || !assignTechId}
              onClick={() => assignVisitMutation.mutate()}
            >
              Assign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Complete PM Visit Sheet */}
      <Sheet
        open={Boolean(completeVisitTarget)}
        onOpenChange={(o) => !o && setCompleteVisitTarget(null)}
      >
        <SheetContent className="flex w-full flex-col sm:max-w-xl">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2 text-base font-semibold">
              <CalendarCheck2 className="size-4 text-primary" />
              Complete PM Visit ({completeVisitTarget?.visitNumber})
            </SheetTitle>
            <SheetDescription className="text-xs">
              Run inspection checks, consume any replacement spare parts, and
              upload site proof photos.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto py-3 pr-1">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Checklist Template (Optional)
              </Label>
              <Select
                value={visitTemplateId}
                onValueChange={(id) => {
                  setVisitTemplateId(id);
                  if (id !== 'none') {
                    const tpl = templates.find((t) => t.id === id);
                    if (tpl) {
                      setVisitChecklist(
                        tpl.items.map((it) => ({
                          itemKey: it.itemKey,
                          title: it.title,
                          status: 'pass',
                          remarks: '',
                        })),
                      );
                    }
                  }
                }}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none" className="text-xs">
                    Standard PM Safety Check
                  </SelectItem>
                  {templates.map((t) => (
                    <SelectItem key={t.id} value={t.id} className="text-xs">
                      {t.code} — {t.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold">Checklist Items</Label>
              {visitChecklist.map((row, idx) => (
                <div
                  key={row.itemKey}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-xs"
                >
                  <span className="flex-1 font-medium">{row.title}</span>
                  <Select
                    value={row.status}
                    onValueChange={(val) => {
                      const next = [...visitChecklist];
                      next[idx] = {
                        ...row,
                        status: val as AmcVisitChecklistResult['status'],
                      };
                      setVisitChecklist(next);
                    }}
                  >
                    <SelectTrigger className="h-7 w-24 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pass" className="text-xs">
                        Pass
                      </SelectItem>
                      <SelectItem value="fail" className="text-xs">
                        Fail
                      </SelectItem>
                      <SelectItem value="na" className="text-xs">
                        N/A
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>

            {completeVisitTarget &&
              renderSpareConsumerBox({ visitId: completeVisitTarget.id })}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Findings Summary *</Label>
              <Textarea
                rows={3}
                className="text-xs"
                placeholder="Pressure gauges calibrated, panel battery tested 24.1V, nozzle unobstructed..."
                value={visitFindings}
                onChange={(e) => setVisitFindings(e.target.value)}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Client Signatory Name *
                </Label>
                <Input
                  className="h-9 text-xs"
                  placeholder="Site facility officer"
                  value={visitSignatory}
                  onChange={(e) => setVisitSignatory(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Site Photos / Signed Sheet (PDF/JPG/PNG)
                </Label>
                <Input
                  type="file"
                  multiple
                  accept=".pdf,image/jpeg,image/png"
                  className="h-9 text-xs"
                  onChange={(e) =>
                    setVisitPhotos(Array.from(e.target.files ?? []))
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Client Remarks</Label>
              <Input
                className="h-9 text-xs"
                value={visitClientRemarks}
                onChange={(e) => setVisitClientRemarks(e.target.value)}
              />
            </div>

            {completeVisitMutation.isError && (
              <MutationRetryAlert
                error={completeVisitMutation.error}
                isPending={completeVisitMutation.isPending}
                onRetry={() => completeVisitMutation.mutate()}
              />
            )}
          </div>

          <SheetFooter className="border-t pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCompleteVisitTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 text-xs"
              disabled={
                completeVisitMutation.isPending ||
                visitFindings.trim().length < 3 ||
                visitSignatory.trim().length < 2
              }
              onClick={() => completeVisitMutation.mutate()}
            >
              {completeVisitMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Submit Completed Visit
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Log Ticket Dialog */}
      <Dialog open={logTicketOpen} onOpenChange={setLogTicketOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Log Breakdown Ticket ({contract.amcNumber})
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Priority</Label>
                <Select
                  value={ticketPriority}
                  onValueChange={(v) =>
                    setTicketPriority(v as AmcTicketPriority)
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="critical" className="text-xs">
                      Critical
                    </SelectItem>
                    <SelectItem value="high" className="text-xs">
                      High
                    </SelectItem>
                    <SelectItem value="medium" className="text-xs">
                      Medium
                    </SelectItem>
                    <SelectItem value="low" className="text-xs">
                      Low
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Reported By *</Label>
                <Input
                  className="h-9 text-xs"
                  value={ticketReporter}
                  onChange={(e) => setTicketReporter(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Related Asset (Optional)
              </Label>
              <Select value={ticketAssetId} onValueChange={setTicketAssetId}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none" className="text-xs">
                    General Site System
                  </SelectItem>
                  {contract.assets.map((a) => (
                    <SelectItem key={a.id} value={a.id} className="text-xs">
                      {a.assetName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Issue Description *</Label>
              <Textarea
                rows={3}
                className="text-xs"
                value={ticketIssue}
                onChange={(e) => setTicketIssue(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setLogTicketOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 text-xs"
              disabled={
                logTicketMutation.isPending ||
                ticketReporter.trim().length < 2 ||
                ticketIssue.trim().length < 5
              }
              onClick={() => logTicketMutation.mutate()}
            >
              Create Ticket
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Resolve Ticket & Consume Spares Sheet */}
      <Sheet
        open={Boolean(resolveTicketTarget)}
        onOpenChange={(o) => !o && setResolveTicketTarget(null)}
      >
        <SheetContent className="flex w-full flex-col sm:max-w-lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2 text-base font-semibold">
              <Wrench className="size-4 text-primary" />
              Resolve Ticket ({resolveTicketTarget?.ticketNumber})
            </SheetTitle>
            <SheetDescription className="text-xs">
              Log root cause, consume replacement spares from warehouse stock,
              and submit resolution notes.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto py-3 pr-1">
            {resolveTicketTarget &&
              renderSpareConsumerBox({ ticketId: resolveTicketTarget.id })}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Root Cause *</Label>
              <Textarea
                rows={2}
                className="text-xs"
                placeholder="Faulty pressure switch diaphragm / detector loop short..."
                value={ticketRootCause}
                onChange={(e) => setTicketRootCause(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Resolution Notes *</Label>
              <Textarea
                rows={3}
                className="text-xs"
                placeholder="Replaced switch, tested auto pump start/stop pressure cut-in..."
                value={ticketResolution}
                onChange={(e) => setTicketResolution(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Client Signatory (Optional)
              </Label>
              <Input
                className="h-9 text-xs"
                value={ticketSignatory}
                onChange={(e) => setTicketSignatory(e.target.value)}
              />
            </div>
          </div>

          <SheetFooter className="border-t pt-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setResolveTicketTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 text-xs"
              disabled={
                resolveTicketMutation.isPending ||
                ticketRootCause.trim().length < 3 ||
                ticketResolution.trim().length < 3
              }
              onClick={() => resolveTicketMutation.mutate()}
            >
              {resolveTicketMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Mark Resolved
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Generate Invoice from AMC Billing Schedule Dialog */}
      <Dialog
        open={Boolean(invoiceScheduleTarget)}
        onOpenChange={(o) => !o && setInvoiceScheduleTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Generate Finance Invoice (Installment #
              {invoiceScheduleTarget?.installmentNumber})
            </DialogTitle>
            <DialogDescription className="text-xs">
              Creates a Phase 9 draft Customer Invoice combining installment (
              {invoiceScheduleTarget
                ? formatAmcInr(invoiceScheduleTarget.amount)
                : ''}
              ) plus any unbilled non-comprehensive spares.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Tax %</Label>
                <Input
                  className="h-9 text-xs font-mono"
                  value={invoiceTaxPct}
                  onChange={(e) => setInvoiceTaxPct(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">SAC / HSN</Label>
                <Input
                  className="h-9 text-xs font-mono"
                  value={invoiceHsn}
                  onChange={(e) => setInvoiceHsn(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Tax Label</Label>
              <Input
                className="h-9 text-xs"
                value={invoiceTaxLabel}
                onChange={(e) => setInvoiceTaxLabel(e.target.value)}
              />
            </div>
            <Alert>
              <ShieldAlert className="size-4" />
              <AlertDescription className="text-[11px]">
                Once created, review and issue this invoice from Finance →
                Invoices (non-admin independent approval enforced).
              </AlertDescription>
            </Alert>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setInvoiceScheduleTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9 text-xs"
              disabled={generateInvoiceMutation.isPending}
              onClick={() => generateInvoiceMutation.mutate()}
            >
              {generateInvoiceMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Create Draft Invoice
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
