import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileText,
  Flame,
  Loader2,
  Package,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Target,
  Trash2,
  Undo2,
  Upload,
  Wrench,
  X,
  XCircle,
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
  cancelAmcContract,
  cancelAmcTicket,
  cancelAmcVisit,
  closeAmcTicket,
  completeAmcVisit,
  createAmcRenewalLead,
  createAmcTicket,
  createInvoiceFromAmcSchedule,
  createInvoiceFromAmcSpares,
  createTicketFromAmcVisit,
  deleteAmcAsset,
  renewAmcContract,
  resolveAmcTicket,
  returnAmcSpare,
  returnAmcVisit,
  startAmcTicket,
  startAmcVisit,
  updateAmcAsset,
  updateAmcContract,
  verifyAmcVisit,
  type AmcAssetCategory,
  type AmcBillingFrequency,
  type AmcBillingSchedule,
  type AmcContractType,
  type AmcInstalledAsset,
  type AmcSpareConsumption,
  type AmcTicketItem,
  type AmcTicketPriority,
  type AmcVisitChecklistResult,
  type AmcVisitFrequency,
  type AmcVisitItem,
} from '@/api/amc';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import { MutationRetryAlert } from '@/components/feedback/MutationRetryAlert';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetBody,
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
  getTicketSlaBadge,
} from './amcFormat';
import { ConsumeSpareSheet, SpareConsumerFields } from './ConsumeSpareSheet';
import {
  buildDefaultChecklistFromTemplate,
  SectionedChecklistRunner,
  STANDARD_FALLBACK_CHECKLIST,
} from './SectionedChecklistRunner';
import { siteLayoutQuery } from '@/api/siteLayout';
import { SiteLayoutBuilder } from '@/components/site-layout/SiteLayoutBuilder';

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

  const [visitFilter, setVisitFilter] = useState<'all' | 'pending' | 'done'>(
    'all',
  );
  const [ticketFilter, setTicketFilter] = useState<
    'all' | 'active' | 'resolved' | 'closed'
  >('all');

  const contractQuery = useQuery(amcContractDetailQuery(contractId));
  const lookupsQuery = useQuery(amcLookupsQuery());
  const contract = contractQuery.data;
  const siteLayout = useQuery({
    ...siteLayoutQuery(contract?.siteId ?? ''),
    enabled: Boolean(contract?.siteId),
  });
  const [layoutSheetOpen, setLayoutSheetOpen] = useState(false);

  // Edit Draft Contract Sheet
  const [editContractOpen, setEditContractOpen] = useState(false);
  const [editContractType, setEditContractType] =
    useState<AmcContractType>('comprehensive');
  const [editStartDate, setEditStartDate] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [editVisitFreq, setEditVisitFreq] =
    useState<AmcVisitFrequency>('quarterly');
  const [editBillingFreq, setEditBillingFreq] =
    useState<AmcBillingFrequency>('quarterly');
  const [editContractValue, setEditContractValue] = useState('');
  const [editDefaultTechId, setEditDefaultTechId] = useState('none');
  const [editTermsNotes, setEditTermsNotes] = useState('');

  // Cancel Contract Sheet
  const [cancelContractOpen, setCancelContractOpen] = useState(false);
  const [cancelContractReason, setCancelContractReason] = useState('');
  const [forceCancelContract, setForceCancelContract] = useState(false);

  // Add / Edit Asset Sheet
  const [assetSheetOpen, setAssetSheetOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<AmcInstalledAsset | null>(
    null,
  );
  const [assetName, setAssetName] = useState('');
  const [assetCategory, setAssetCategory] =
    useState<AmcAssetCategory>('extinguishers');
  const [assetItemId, setAssetItemId] = useState('none');
  const [assetBrandMake, setAssetBrandMake] = useState('');
  const [assetSerial, setAssetSerial] = useState('');
  const [assetLocation, setAssetLocation] = useState('');
  const [assetQty, setAssetQty] = useState('1');
  const [assetWarrantyDate, setAssetWarrantyDate] = useState('');
  const [assetRefillDate, setAssetRefillDate] = useState('');
  const [assetStatus, setAssetStatus] = useState<'active' | 'decommissioned'>(
    'active',
  );

  // Renew Contract Sheet
  const [renewOpen, setRenewOpen] = useState(false);
  const [renewValue, setRenewValue] = useState('');

  // Visit Lifecycle Sheets
  const [assignVisitTarget, setAssignVisitTarget] =
    useState<AmcVisitItem | null>(null);
  const [assignTechId, setAssignTechId] = useState('');
  const [assignScheduledDate, setAssignScheduledDate] = useState('');
  const [assignTemplateId, setAssignTemplateId] = useState('none');

  const [returnVisitTarget, setReturnVisitTarget] =
    useState<AmcVisitItem | null>(null);
  const [returnRemarks, setReturnRemarks] = useState('');

  const [cancelVisitTarget, setCancelVisitTarget] =
    useState<AmcVisitItem | null>(null);
  const [cancelVisitReason, setCancelVisitReason] = useState('');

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

  // Ticket Lifecycle Sheets
  const [logTicketOpen, setLogTicketOpen] = useState(false);
  const [ticketAssetId, setTicketAssetId] = useState('none');
  const [ticketPriority, setTicketPriority] =
    useState<AmcTicketPriority>('high');
  const [ticketReporter, setTicketReporter] = useState('');
  const [ticketIssue, setTicketIssue] = useState('');

  const [cancelTicketTarget, setCancelTicketTarget] =
    useState<AmcTicketItem | null>(null);
  const [cancelTicketReason, setCancelTicketReason] = useState('');

  const [resolveTicketTarget, setResolveTicketTarget] =
    useState<AmcTicketItem | null>(null);
  const [ticketRootCause, setTicketRootCause] = useState('');
  const [ticketResolution, setTicketResolution] = useState('');
  const [ticketSignatory, setTicketSignatory] = useState('');

  // Standalone Spare Consumption & Return Sheets
  const [spareSheetTarget, setSpareSheetTarget] = useState<{
    label: string;
    target: { visitId?: string; ticketId?: string };
  } | null>(null);
  const [returnSpareTarget, setReturnSpareTarget] =
    useState<AmcSpareConsumption | null>(null);
  const [returnSpareReason, setReturnSpareReason] = useState('');

  // Invoice generation Sheets (Installment or Standalone Spares)
  const [invoiceScheduleTarget, setInvoiceScheduleTarget] =
    useState<AmcBillingSchedule | null>(null);
  const [invoiceSparesMode, setInvoiceSparesMode] = useState(false);
  const [invoiceTaxPct, setInvoiceTaxPct] = useState('18.00');
  const [invoiceTaxLabel, setInvoiceTaxLabel] = useState(
    'GST 18% (CGST 9% + SGST 9%)',
  );
  const [invoiceHsn, setInvoiceHsn] = useState('998719');

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['amc'] });
  };

  const openEditContract = () => {
    if (!contract) return;
    setEditContractType(contract.contractType);
    setEditStartDate(contract.startDate);
    setEditEndDate(contract.endDate);
    setEditVisitFreq(contract.visitFrequency);
    setEditBillingFreq(contract.billingFrequency);
    setEditContractValue(contract.contractValue);
    setEditDefaultTechId(contract.defaultTechnicianUserId ?? 'none');
    setEditTermsNotes(contract.termsNotes ?? '');
    setEditContractOpen(true);
  };

  const openAddAsset = () => {
    setEditingAsset(null);
    setAssetItemId('none');
    setAssetName('');
    setAssetCategory('extinguishers');
    setAssetBrandMake('');
    setAssetSerial('');
    setAssetLocation('');
    setAssetQty('1');
    setAssetWarrantyDate('');
    setAssetRefillDate('');
    setAssetStatus('active');
    setAssetSheetOpen(true);
  };

  const openEditAsset = (asset: AmcInstalledAsset) => {
    setEditingAsset(asset);
    setAssetItemId(asset.itemId ?? 'none');
    setAssetName(asset.assetName);
    setAssetCategory(asset.assetCategory);
    setAssetBrandMake(asset.brandMake ?? '');
    setAssetSerial(asset.modelSerialNo ?? '');
    setAssetLocation(asset.locationTag ?? '');
    setAssetQty(String(Number(asset.quantity)));
    setAssetWarrantyDate(asset.warrantyEndDate ?? '');
    setAssetRefillDate(asset.nextRefillOrHydrotestDate ?? '');
    setAssetStatus(asset.status);
    setAssetSheetOpen(true);
  };

  const updateContractMutation = useMutation({
    mutationFn: () =>
      updateAmcContract(contract!.id, {
        contractType: editContractType,
        startDate: editStartDate,
        endDate: editEndDate,
        visitFrequency: editVisitFreq,
        billingFrequency: editBillingFreq,
        contractValue: editContractValue.trim(),
        defaultTechnicianUserId:
          editDefaultTechId === 'none' ? null : editDefaultTechId,
        termsNotes: editTermsNotes.trim() || null,
        expectedVersion: contract!.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('Draft AMC contract updated.');
      setEditContractOpen(false);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not update contract.')),
  });

  const cancelContractMutation = useMutation({
    mutationFn: () =>
      cancelAmcContract(contract!.id, {
        reason: cancelContractReason.trim(),
        forceCancel: forceCancelContract,
        expectedVersion: contract!.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('AMC contract cancelled.');
      setCancelContractOpen(false);
      setCancelContractReason('');
      setForceCancelContract(false);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not cancel AMC contract.')),
  });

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

  const saveAssetMutation = useMutation({
    mutationFn: () => {
      const payload = {
        itemId: assetItemId === 'none' ? null : assetItemId,
        assetName: assetName.trim(),
        assetCategory,
        brandMake: assetBrandMake.trim() || null,
        modelSerialNo: assetSerial.trim() || null,
        locationTag: assetLocation.trim() || null,
        quantity: Number(assetQty) || 1,
        warrantyEndDate: assetWarrantyDate || null,
        nextRefillOrHydrotestDate: assetRefillDate || null,
      };
      if (editingAsset) {
        return updateAmcAsset(contract!.id, editingAsset.id, {
          ...payload,
          status: assetStatus,
        });
      }
      return addAmcAsset(contract!.id, payload);
    },
    onSuccess: () => {
      invalidateAll();
      toast.success(editingAsset ? 'Asset updated.' : 'Installed asset added.');
      setAssetSheetOpen(false);
      setEditingAsset(null);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not save asset.')),
  });

  const deleteAssetMutation = useMutation({
    mutationFn: (assetId: string) => deleteAmcAsset(contract!.id, assetId),
    onSuccess: () => {
      invalidateAll();
      toast.success('Draft asset removed.');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not delete asset.')),
  });

  const assignVisitMutation = useMutation({
    mutationFn: () =>
      assignAmcVisit(assignVisitTarget!.id, {
        assignedTechnicianUserId: assignTechId,
        scheduledDate: assignScheduledDate || undefined,
        checklistTemplateId:
          assignTemplateId === 'none' ? null : assignTemplateId,
        expectedVersion: assignVisitTarget!.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('PM visit updated and technician notified.');
      setAssignVisitTarget(null);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not assign technician.')),
  });

  const startVisitMutation = useMutation({
    mutationFn: (v: AmcVisitItem) => startAmcVisit(v.id, v.rowVersion),
    onSuccess: (v) => {
      invalidateAll();
      toast.success(`Started PM visit ${v.visitNumber}.`);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not start PM visit.')),
  });

  const returnVisitMutation = useMutation({
    mutationFn: () =>
      returnAmcVisit(returnVisitTarget!.id, {
        rejectionRemarks: returnRemarks.trim(),
        expectedVersion: returnVisitTarget!.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('PM visit returned for rework.');
      setReturnVisitTarget(null);
      setReturnRemarks('');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not return PM visit.')),
  });

  const cancelVisitMutation = useMutation({
    mutationFn: () =>
      cancelAmcVisit(cancelVisitTarget!.id, {
        reason: cancelVisitReason.trim(),
        expectedVersion: cancelVisitTarget!.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('PM visit cancelled.');
      setCancelVisitTarget(null);
      setCancelVisitReason('');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not cancel PM visit.')),
  });

  const createTicketFromVisitMutation = useMutation({
    mutationFn: (v: AmcVisitItem) => createTicketFromAmcVisit(v.id, {}),
    onSuccess: (t) => {
      invalidateAll();
      toast.success(`Created breakdown ticket ${t.ticketNumber} from failed checks.`);
      setTab('tickets');
    },
    onError: (err) =>
      toast.error(
        getApiErrorMessage(err, 'Could not create ticket from visit.'),
      ),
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
      toast.success('Technician assigned and notified.');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not assign ticket.')),
  });

  const startTicketMutation = useMutation({
    mutationFn: (t: AmcTicketItem) => startAmcTicket(t.id, t.rowVersion),
    onSuccess: (t) => {
      invalidateAll();
      toast.success(`Started work on ticket ${t.ticketNumber}.`);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not start ticket.')),
  });

  const cancelTicketMutation = useMutation({
    mutationFn: () =>
      cancelAmcTicket(cancelTicketTarget!.id, {
        reason: cancelTicketReason.trim(),
        expectedVersion: cancelTicketTarget!.rowVersion,
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('Ticket cancelled.');
      setCancelTicketTarget(null);
      setCancelTicketReason('');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not cancel ticket.')),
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

  const returnSpareMutation = useMutation({
    mutationFn: () =>
      returnAmcSpare(returnSpareTarget!.id, {
        reason: returnSpareReason.trim(),
      }),
    onSuccess: () => {
      invalidateAll();
      toast.success('Spare part returned to MAIN warehouse stock.');
      setReturnSpareTarget(null);
      setReturnSpareReason('');
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not return spare part.')),
  });

  const generateInvoiceMutation = useMutation({
    mutationFn: () => {
      const common = {
        taxPercent: invoiceTaxPct,
        taxLabel: Number(invoiceTaxPct) > 0 ? invoiceTaxLabel.trim() : null,
        hsnSacCode: invoiceHsn.trim() || null,
      };
      if (invoiceSparesMode) {
        return createInvoiceFromAmcSpares(contract!.id, common);
      }
      return createInvoiceFromAmcSchedule(invoiceScheduleTarget!.id, {
        ...common,
        includeUnbilledSpares: true,
      });
    },
    onSuccess: (inv) => {
      invalidateAll();
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      toast.success(`Draft invoice ${inv.invoiceNumber} created.`);
      setInvoiceScheduleTarget(null);
      setInvoiceSparesMode(false);
    },
    onError: (err) =>
      toast.error(getApiErrorMessage(err, 'Could not create invoice.')),
  });

  if (contractQuery.isLoading) {
    return (
      <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </main>
    );
  }

  if (contractQuery.isError || !contract) {
    return (
      <main className="mx-auto max-w-4xl p-6">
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
      </main>
    );
  }

  const remainingDays = daysUntilDate(contract.endDate);
  const templates = lookupsQuery.data?.checklistTemplates ?? [];
  const usersList = lookupsQuery.data?.users ?? [];
  const warehousesList = lookupsQuery.data?.warehouses ?? [];
  const itemsList = lookupsQuery.data?.items ?? [];

  const nonCancelledVisits = contract.visits.filter(
    (v) => v.status !== 'cancelled',
  );
  const verifiedVisitsCount = nonCancelledVisits.filter(
    (v) => v.status === 'verified',
  ).length;
  const pmCompletionPct =
    nonCancelledVisits.length > 0
      ? Math.round((verifiedVisitsCount / nonCancelledVisits.length) * 100)
      : 0;
  const openTickets = contract.tickets.filter(
    (t) =>
      t.status === 'open' ||
      t.status === 'assigned' ||
      t.status === 'in_progress',
  );
  const breachedTicketsCount = openTickets.filter(
    (t) => getTicketSlaBadge(t)?.breached,
  ).length;
  const unbilledSparesCount =
    contract.profitability?.unbilledSparesCount ??
    contract.spares.filter(
      (s) =>
        !s.returnedAt &&
        s.isBillable &&
        s.billingStatus === 'ready_for_invoicing' &&
        !s.linkedInvoiceId,
    ).length;
  const grossMarginPct = contract.profitability?.grossMarginPct ?? '0.00';

  const activeCompleteTemplateItems =
    visitTemplateId !== 'none'
      ? (templates.find((t) => t.id === visitTemplateId)?.items ?? [])
      : [];

  const openCompleteVisit = (v: AmcVisitItem) => {
    setCompleteVisitTarget(v);
    const tplId = v.checklistTemplateId ?? 'none';
    setVisitTemplateId(tplId);
    if (v.checklistResultsJson && v.checklistResultsJson.length > 0) {
      setVisitChecklist(v.checklistResultsJson);
    } else if (tplId !== 'none') {
      const tpl = templates.find((t) => t.id === tplId);
      setVisitChecklist(
        tpl
          ? buildDefaultChecklistFromTemplate(tpl.items)
          : [...STANDARD_FALLBACK_CHECKLIST],
      );
    } else {
      setVisitChecklist([...STANDARD_FALLBACK_CHECKLIST]);
    }
    setVisitFindings(v.findingsSummary ?? '');
    setVisitSignatory(v.clientSignatoryName ?? '');
    setVisitClientRemarks(v.clientRemarks ?? '');
    setVisitPhotos([]);
  };

  const canReturnSpare = (sp: AmcSpareConsumption) => {
    if (!canConsumeSpares) return false;
    if (sp.returnedAt || sp.billingStatus === 'invoiced' || sp.linkedInvoiceId) {
      return false;
    }
    if (sp.visitId) {
      const v = contract.visits.find((x) => x.id === sp.visitId);
      if (v && v.status === 'verified') return false;
    }
    if (sp.ticketId) {
      const t = contract.tickets.find((x) => x.id === sp.ticketId);
      if (t && t.status === 'closed') return false;
    }
    return true;
  };

  const filteredVisits = contract.visits.filter((v) => {
    if (visitFilter === 'pending') {
      return (
        v.status === 'scheduled' ||
        v.status === 'in_progress' ||
        v.status === 'missed'
      );
    }
    if (visitFilter === 'done') {
      return v.status === 'completed' || v.status === 'verified';
    }
    return true;
  });

  const filteredTickets = contract.tickets.filter((t) => {
    if (ticketFilter === 'active') {
      return (
        t.status === 'open' ||
        t.status === 'assigned' ||
        t.status === 'in_progress'
      );
    }
    if (ticketFilter === 'resolved') return t.status === 'resolved';
    if (ticketFilter === 'closed') {
      return t.status === 'closed' || t.status === 'cancelled';
    }
    return true;
  });

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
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
          <CardHeader className="space-y-4 pb-4">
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
                        'font-mono text-xs',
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
                <div className="flex flex-wrap items-center gap-2">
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
                  {siteLayout.data && (
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        siteLayout.data.summary.layoutStatus === 'pending' ||
                        siteLayout.data.summary.activeStructureCount === 0
                          ? 'outline'
                          : 'ghost'
                      }
                      className={cn(
                        'h-6 gap-1 px-2 text-[11px]',
                        (siteLayout.data.summary.layoutStatus === 'pending' ||
                          siteLayout.data.summary.activeStructureCount === 0) &&
                          'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20',
                      )}
                      onClick={() => setLayoutSheetOpen(true)}
                    >
                      <Building2 className="size-3" />
                      {siteLayout.data.summary.activeStructureCount > 0
                        ? `${siteLayout.data.summary.activeStructureCount} Structures · ${siteLayout.data.summary.activeFloorCount} Floors`
                        : 'Setup Building Towers & Floors'}
                    </Button>
                  )}
                </div>
              </div>

              {canManageContract && (
                <div className="flex flex-wrap items-center gap-2">
                  {contract.status === 'draft' && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 gap-1.5 text-xs"
                        onClick={openEditContract}
                      >
                        <Edit3 className="size-3.5" />
                        Edit Draft
                      </Button>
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
                    </>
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

                  {(contract.status === 'draft' ||
                    contract.status === 'active') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-9 gap-1.5 text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400"
                      onClick={() => setCancelContractOpen(true)}
                    >
                      <XCircle className="size-3.5" />
                      Cancel Contract
                    </Button>
                  )}
                </div>
              )}
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-2 gap-3 border-t pt-3.5 sm:grid-cols-5">
              <div className="rounded-xl border bg-muted/20 px-3.5 py-2.5">
                <p className="text-xs text-muted-foreground">Contract Status</p>
                <p className="mt-0.5 text-sm font-semibold">
                  {formatAmcLabel(contract.status)}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {formatAmcLabel(contract.visitFrequency)} PM ·{' '}
                  {formatAmcLabel(contract.billingFrequency)}
                </p>
              </div>
              <div className="rounded-xl border bg-muted/20 px-3.5 py-2.5">
                <p className="text-xs text-muted-foreground">PM Completion</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                  {pmCompletionPct}%{' '}
                  <span className="text-xs font-normal text-muted-foreground">
                    ({verifiedVisitsCount}/{nonCancelledVisits.length})
                  </span>
                </p>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{ width: `${Math.min(100, pmCompletionPct)}%` }}
                  />
                </div>
              </div>
              <div className="rounded-xl border bg-muted/20 px-3.5 py-2.5">
                <p className="text-xs text-muted-foreground">Open Tickets</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                  {openTickets.length}{' '}
                  {breachedTicketsCount > 0 && (
                    <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                      ({breachedTicketsCount} SLA breached)
                    </span>
                  )}
                </p>
              </div>
              <div className="rounded-xl border bg-muted/20 px-3.5 py-2.5">
                <p className="text-xs text-muted-foreground">Unbilled Spares</p>
                <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
                  {unbilledSparesCount}
                </p>
              </div>
              <div className="rounded-xl border bg-muted/20 px-3.5 py-2.5">
                <p className="text-xs text-muted-foreground">Gross Margin</p>
                <p
                  className={cn(
                    'mt-0.5 font-mono text-sm font-semibold tabular-nums',
                    Number(grossMarginPct) < 20
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400',
                  )}
                >
                  {grossMarginPct}%
                </p>
              </div>
            </div>

            {contract.termsNotes && (
              <div className="rounded-xl border bg-muted/15 px-3.5 py-2.5 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">
                  SLA &amp; Terms:
                </span>{' '}
                {contract.termsNotes}
              </div>
            )}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Covered Site Equipment</h2>
              <p className="text-xs text-muted-foreground">
                Track serial numbers, warranty end dates, and extinguisher
                refill / hydro-test due dates.
              </p>
            </div>
            {canManageContract &&
              (contract.status === 'draft' || contract.status === 'active') && (
                <Button
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={openAddAsset}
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
                    <TableHead className="text-xs">Status</TableHead>
                    {canManageContract &&
                      (contract.status === 'draft' ||
                        contract.status === 'active') && (
                        <TableHead className="text-right text-xs">
                          Actions
                        </TableHead>
                      )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contract.assets.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={8}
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
                              <p className="font-mono text-xs text-muted-foreground">
                                {asset.itemCode}
                              </p>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            <Badge variant="outline" className="text-xs">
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
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-xs',
                                asset.status === 'active'
                                  ? amcStatusTone.active
                                  : amcStatusTone.cancelled,
                              )}
                            >
                              {formatAmcLabel(asset.status)}
                            </Badge>
                          </TableCell>
                          {canManageContract &&
                            (contract.status === 'draft' ||
                              contract.status === 'active') && (
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-1">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 gap-1 px-2 text-xs"
                                    onClick={() => openEditAsset(asset)}
                                  >
                                    <Edit3 className="size-3" />
                                    Edit
                                  </Button>
                                  {contract.status === 'draft' && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 gap-1 px-2 text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400"
                                      disabled={deleteAssetMutation.isPending}
                                      onClick={() =>
                                        deleteAssetMutation.mutate(asset.id)
                                      }
                                    >
                                      <Trash2 className="size-3" />
                                      Delete
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            )}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">
                Preventive Maintenance (PM) Visits
              </h2>
              <p className="text-xs text-muted-foreground">
                Start, execute sectioned inspections, return for rework, verify
                for immutable PDF reports, or escalate failed checks into tickets.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border bg-muted/30 p-0.5">
                {[
                  { key: 'all', label: `All (${contract.visits.length})` },
                  { key: 'pending', label: 'Action Needed' },
                  { key: 'done', label: 'Completed & Verified' },
                ].map((opt) => (
                  <Button
                    key={opt.key}
                    type="button"
                    size="sm"
                    variant={visitFilter === opt.key ? 'secondary' : 'ghost'}
                    className="h-7 px-2.5 text-xs"
                    onClick={() =>
                      setVisitFilter(opt.key as 'all' | 'pending' | 'done')
                    }
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
              {canManageContract && (
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs"
                >
                  <Link to="/amc/templates">
                    <ExternalLink className="size-3.5" />
                    Checking Templates
                  </Link>
                </Button>
              )}
            </div>
          </div>

          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Visit #</TableHead>
                    <TableHead className="text-xs">Scheduled / Actual</TableHead>
                    <TableHead className="text-xs">Technician</TableHead>
                    <TableHead className="text-xs">Status &amp; Health</TableHead>
                    <TableHead className="text-right text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredVisits.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={5}
                        className="py-8 text-center text-xs text-muted-foreground"
                      >
                        {contract.visits.length === 0
                          ? 'Activate this draft AMC contract to auto-generate PM visits.'
                          : 'No PM visits match this filter.'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredVisits.map((v) => {
                      const failedCount = (
                        v.checklistResultsJson ?? []
                      ).filter((r) => r.status === 'fail').length;
                      return (
                        <TableRow key={v.id}>
                          <TableCell className="font-mono text-xs font-semibold">
                            {v.visitNumber}
                            {v.rejectionRemarks && v.status === 'in_progress' && (
                              <p className="mt-0.5 font-sans text-xs font-normal text-amber-600 dark:text-amber-400">
                                Returned: {v.rejectionRemarks}
                              </p>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-xs tabular-nums">
                            {v.scheduledDate}
                            {v.actualVisitDate && (
                              <span className="block text-xs text-muted-foreground">
                                Done {v.actualVisitDate}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            {v.technicianName || 'Unassigned'}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className={cn(
                                  'text-xs',
                                  amcStatusTone[v.status] ?? '',
                                )}
                              >
                                {formatAmcLabel(v.status)}
                              </Badge>
                              {v.healthScorePct && (
                                <Badge
                                  variant="outline"
                                  className="font-mono text-xs"
                                >
                                  {Number(v.healthScorePct).toFixed(0)}% Health
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {canExecuteVisit &&
                                (v.status === 'scheduled' ||
                                  v.status === 'in_progress' ||
                                  v.status === 'missed') && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-xs"
                                    onClick={() => {
                                      setAssignVisitTarget(v);
                                      setAssignTechId(
                                        v.assignedTechnicianUserId ?? '',
                                      );
                                      setAssignScheduledDate(v.scheduledDate);
                                      setAssignTemplateId(
                                        v.checklistTemplateId ?? 'none',
                                      );
                                    }}
                                  >
                                    {v.status === 'missed'
                                      ? 'Reschedule'
                                      : 'Assign'}
                                  </Button>
                                )}

                              {canExecuteVisit && v.status === 'scheduled' && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="h-7 gap-1 px-2 text-xs"
                                  disabled={startVisitMutation.isPending}
                                  onClick={() => startVisitMutation.mutate(v)}
                                >
                                  <Play className="size-3" />
                                  Start
                                </Button>
                              )}

                              {canConsumeSpares &&
                                contract.status === 'active' &&
                                (v.status === 'scheduled' ||
                                  v.status === 'in_progress' ||
                                  v.status === 'completed') && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 px-2 text-xs"
                                    onClick={() =>
                                      setSpareSheetTarget({
                                        label: `PM Visit ${v.visitNumber}`,
                                        target: { visitId: v.id },
                                      })
                                    }
                                  >
                                    <Package className="size-3" />
                                    Spares
                                  </Button>
                                )}

                              {canExecuteVisit &&
                                (v.status === 'scheduled' ||
                                  v.status === 'in_progress') && (
                                  <Button
                                    size="sm"
                                    className="h-7 px-2.5 text-xs"
                                    onClick={() => openCompleteVisit(v)}
                                  >
                                    Complete Visit
                                  </Button>
                                )}

                              {canManageContract &&
                                (v.status === 'scheduled' ||
                                  v.status === 'in_progress') && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400"
                                    onClick={() => {
                                      setCancelVisitTarget(v);
                                      setCancelVisitReason('');
                                    }}
                                  >
                                    Cancel
                                  </Button>
                                )}

                              {canVerifyVisit && v.status === 'completed' && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 px-2 text-xs"
                                    onClick={() => {
                                      setReturnVisitTarget(v);
                                      setReturnRemarks('');
                                    }}
                                  >
                                    <RotateCcw className="size-3" />
                                    Return
                                  </Button>
                                  <Button
                                    size="sm"
                                    className="h-7 gap-1 px-2.5 text-xs"
                                    disabled={verifyVisitMutation.isPending}
                                    onClick={() => verifyVisitMutation.mutate(v)}
                                  >
                                    <ShieldCheck className="size-3" />
                                    Verify & PDF
                                  </Button>
                                </>
                              )}

                              {canManageTicket &&
                                contract.status === 'active' &&
                                v.status === 'verified' &&
                                failedCount > 0 && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 border-amber-500/40 px-2 text-xs text-amber-700 dark:text-amber-300"
                                    disabled={
                                      createTicketFromVisitMutation.isPending
                                    }
                                    onClick={() =>
                                      createTicketFromVisitMutation.mutate(v)
                                    }
                                  >
                                    <AlertTriangle className="size-3" />
                                    Ticket ({failedCount} Failed)
                                  </Button>
                                )}

                              {v.hasPdf && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      asChild
                                      size="sm"
                                      variant="secondary"
                                      className="h-7 gap-1 px-2 text-xs"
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
                                  className="h-7 px-2 text-xs"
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
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* 3. Breakdown Tickets */}
        <TabsContent value="tickets" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">
                Breakdown & Complaint Tickets
              </h2>
              <p className="text-xs text-muted-foreground">
                Log emergency calls, track SLA response/resolution targets,
                consume spares, and record independent closure.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border bg-muted/30 p-0.5">
                {[
                  { key: 'all', label: `All (${contract.tickets.length})` },
                  { key: 'active', label: `Active (${openTickets.length})` },
                  { key: 'resolved', label: 'Resolved' },
                  { key: 'closed', label: 'Closed' },
                ].map((opt) => (
                  <Button
                    key={opt.key}
                    type="button"
                    size="sm"
                    variant={ticketFilter === opt.key ? 'secondary' : 'ghost'}
                    className="h-7 px-2.5 text-xs"
                    onClick={() =>
                      setTicketFilter(
                        opt.key as 'all' | 'active' | 'resolved' | 'closed',
                      )
                    }
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
              {canManageTicket && contract.status === 'active' && (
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
          </div>

          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Ticket #</TableHead>
                    <TableHead className="text-xs">Issue / Asset</TableHead>
                    <TableHead className="text-xs">Priority &amp; SLA</TableHead>
                    <TableHead className="text-xs">Technician</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-right text-xs">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredTickets.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="py-8 text-center text-xs text-muted-foreground"
                      >
                        {contract.tickets.length === 0
                          ? 'No breakdown tickets logged on this AMC.'
                          : 'No breakdown tickets match this filter.'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredTickets.map((t) => {
                      const sla = getTicketSlaBadge(t);
                      return (
                        <TableRow key={t.id}>
                          <TableCell className="font-mono text-xs font-semibold">
                            {t.ticketNumber}
                          </TableCell>
                          <TableCell className="max-w-xs text-xs">
                            <p className="font-medium">{t.issueDescription}</p>
                            <p className="text-xs text-muted-foreground">
                              By {t.reportedByName}
                              {t.assetName ? ` · ${t.assetName}` : ''}
                            </p>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className={cn(
                                  'text-xs',
                                  amcPriorityTone[t.priority] ?? '',
                                )}
                              >
                                {formatAmcLabel(t.priority)}
                              </Badge>
                              {sla && (
                                <Badge
                                  variant="outline"
                                  className={cn('font-mono text-xs', sla.tone)}
                                >
                                  {sla.label}
                                </Badge>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs">
                            {t.technicianName || 'Unassigned'}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-xs',
                                amcStatusTone[t.status] ?? '',
                              )}
                            >
                              {formatAmcLabel(t.status)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {canManageTicket &&
                                (t.status === 'open' ||
                                  t.status === 'assigned' ||
                                  t.status === 'in_progress') &&
                                usersList.length > 0 && (
                                  <Select
                                    value={t.assignedTechnicianUserId ?? ''}
                                    onValueChange={(techId) =>
                                      assignTicketMutation.mutate({
                                        ticket: t,
                                        techId,
                                      })
                                    }
                                  >
                                    <SelectTrigger className="h-7 w-32 text-xs">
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

                              {canManageTicket && t.status === 'assigned' && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="h-7 gap-1 px-2 text-xs"
                                  disabled={startTicketMutation.isPending}
                                  onClick={() => startTicketMutation.mutate(t)}
                                >
                                  <Play className="size-3" />
                                  Start
                                </Button>
                              )}

                              {canConsumeSpares &&
                                contract.status === 'active' &&
                                (t.status === 'open' ||
                                  t.status === 'assigned' ||
                                  t.status === 'in_progress' ||
                                  t.status === 'resolved') && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 px-2 text-xs"
                                    onClick={() =>
                                      setSpareSheetTarget({
                                        label: `Ticket ${t.ticketNumber}`,
                                        target: { ticketId: t.id },
                                      })
                                    }
                                  >
                                    <Package className="size-3" />
                                    Spares
                                  </Button>
                                )}

                              {canManageTicket &&
                                (t.status === 'open' ||
                                  t.status === 'assigned' ||
                                  t.status === 'in_progress') && (
                                  <>
                                    <Button
                                      size="sm"
                                      className="h-7 gap-1 px-2.5 text-xs"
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
                                      Resolve
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700 dark:text-rose-400"
                                      onClick={() => {
                                        setCancelTicketTarget(t);
                                        setCancelTicketReason('');
                                      }}
                                    >
                                      Cancel
                                    </Button>
                                  </>
                                )}

                              {canManageTicket && t.status === 'resolved' && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="h-7 px-2.5 text-xs"
                                  disabled={closeTicketMutation.isPending}
                                  onClick={() => closeTicketMutation.mutate(t)}
                                >
                                  Close Ticket
                                </Button>
                              )}
                            </div>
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

        {/* 4. Billing & Spares */}
        <TabsContent value="billing" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                    <FileText className="size-4 text-primary" />
                    AMC Installment Billing Schedule
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Due installments and unbilled non-comprehensive spare parts
                    flow into Customer Invoices.
                  </CardDescription>
                </div>
                {canInvoice &&
                  contract.status !== 'draft' &&
                  contract.status !== 'cancelled' &&
                  unbilledSparesCount > 0 && (
                    <Button
                      size="sm"
                      className="h-8 gap-1.5 text-xs"
                      onClick={() => {
                        setInvoiceScheduleTarget(null);
                        setInvoiceSparesMode(true);
                      }}
                    >
                      <FileText className="size-3.5" />
                      Invoice Unbilled Spares ({unbilledSparesCount})
                    </Button>
                  )}
              </div>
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
                              'text-xs',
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
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <Link
                                to={`/finance/invoices/${sched.linkedInvoiceId}`}
                              >
                                <ExternalLink className="size-3" />
                                View Invoice
                              </Link>
                            </Button>
                          ) : canInvoice &&
                            contract.status === 'active' &&
                            sched.billingStatus !== 'cancelled' ? (
                            <Button
                              size="sm"
                              className="h-7 px-2.5 text-xs"
                              onClick={() => {
                                setInvoiceSparesMode(false);
                                setInvoiceScheduleTarget(sched);
                              }}
                            >
                              Generate Invoice
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">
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
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                    <Package className="size-4 text-primary" />
                    Spare Parts Consumption Ledger
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Comprehensive cost:{' '}
                    <span className="font-mono font-medium">
                      {formatAmcInr(
                        contract.profitability?.comprehensiveSparesCost ?? '0',
                      )}
                    </span>{' '}
                    · Billable extras:{' '}
                    <span className="font-mono font-medium">
                      {formatAmcInr(
                        contract.profitability?.billableSparesValue ?? '0',
                      )}
                    </span>
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Item & Brand</TableHead>
                    <TableHead className="text-xs">Warehouse</TableHead>
                    <TableHead className="text-right text-xs">Qty</TableHead>
                    <TableHead className="text-right text-xs">Unit Rate</TableHead>
                    <TableHead className="text-xs">Billing</TableHead>
                    <TableHead className="text-right text-xs">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contract.spares.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={6}
                        className="py-6 text-center text-xs text-muted-foreground"
                      >
                        No spare parts consumed yet on PM visits or breakdown
                        tickets.
                      </TableCell>
                    </TableRow>
                  ) : (
                    contract.spares.map((sp) => (
                      <TableRow
                        key={sp.id}
                        className={cn(sp.returnedAt && 'opacity-60')}
                      >
                        <TableCell className="text-xs font-medium">
                          <span className="font-mono text-xs text-muted-foreground">
                            {sp.itemCode}
                          </span>{' '}
                          {sp.itemName}
                          {sp.brandName && (
                            <p className="text-xs text-muted-foreground">
                              {sp.brandName}
                              {sp.manufacturerModel
                                ? ` (${sp.manufacturerModel})`
                                : ''}
                            </p>
                          )}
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
                          {sp.returnedAt ? (
                            <Badge
                              variant="outline"
                              className={cn('text-xs', amcStatusTone.cancelled)}
                            >
                              Returned
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className={cn(
                                'text-xs',
                                amcStatusTone[sp.billingStatus] ?? '',
                              )}
                            >
                              {sp.isBillable
                                ? formatAmcLabel(sp.billingStatus)
                                : 'Covered (AMC)'}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {sp.linkedInvoiceId ? (
                            <Button
                              asChild
                              size="sm"
                              variant="ghost"
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <Link
                                to={`/finance/invoices/${sp.linkedInvoiceId}`}
                              >
                                <ExternalLink className="size-3" />
                                Invoice
                              </Link>
                            </Button>
                          ) : canReturnSpare(sp) ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-xs"
                              onClick={() => {
                                setReturnSpareTarget(sp);
                                setReturnSpareReason('');
                              }}
                            >
                              <Undo2 className="size-3" />
                              Return
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">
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
        </TabsContent>
      </Tabs>

      {/* Edit Draft Contract Sheet */}
      <Sheet open={editContractOpen} onOpenChange={setEditContractOpen}>
        <SheetContent side="right" size="lg">
          <SheetHeader>
            <SheetTitle>Edit Draft AMC ({contract.amcNumber})</SheetTitle>
            <SheetDescription>
              Update contract dates, coverage, schedule, or value before
              activation.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Contract Type</Label>
              <Select
                value={editContractType}
                onValueChange={(v) => setEditContractType(v as AmcContractType)}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="comprehensive" className="text-xs">
                    Comprehensive
                  </SelectItem>
                  <SelectItem value="non_comprehensive" className="text-xs">
                    Non-Comprehensive
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Start Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={editStartDate}
                  onChange={(e) => setEditStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">End Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={editEndDate}
                  onChange={(e) => setEditEndDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Visit Frequency</Label>
                <Select
                  value={editVisitFreq}
                  onValueChange={(v) =>
                    setEditVisitFreq(v as AmcVisitFrequency)
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monthly" className="text-xs">
                      Monthly
                    </SelectItem>
                    <SelectItem value="quarterly" className="text-xs">
                      Quarterly
                    </SelectItem>
                    <SelectItem value="half_yearly" className="text-xs">
                      Half-Yearly
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Billing Frequency
                </Label>
                <Select
                  value={editBillingFreq}
                  onValueChange={(v) =>
                    setEditBillingFreq(v as AmcBillingFrequency)
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="upfront" className="text-xs">
                      Upfront
                    </SelectItem>
                    <SelectItem value="quarterly" className="text-xs">
                      Quarterly
                    </SelectItem>
                    <SelectItem value="half_yearly" className="text-xs">
                      Half-Yearly
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Contract Value (INR)
              </Label>
              <Input
                className="h-9 font-mono text-xs tabular-nums"
                value={editContractValue}
                onChange={(e) => setEditContractValue(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Default Technician
              </Label>
              <SearchableSelect
                value={editDefaultTechId}
                onValueChange={setEditDefaultTechId}
                options={[
                  { value: 'none', label: 'Unassigned' },
                  ...usersList.map((u) => ({ value: u.id, label: u.name })),
                ]}
                placeholder="Choose technician..."
                searchPlaceholder="Search technician..."
                triggerClassName="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Terms & Notes</Label>
              <Textarea
                rows={3}
                className="text-xs"
                value={editTermsNotes}
                onChange={(e) => setEditTermsNotes(e.target.value)}
              />
            </div>
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditContractOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                updateContractMutation.isPending || editEndDate <= editStartDate
              }
              onClick={() => updateContractMutation.mutate()}
            >
              {updateContractMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Save Changes
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Cancel Contract Sheet */}
      <Sheet open={cancelContractOpen} onOpenChange={setCancelContractOpen}>
        <SheetContent side="right" size="sm">
          <SheetHeader>
            <SheetTitle>Cancel {contract.amcNumber}</SheetTitle>
            <SheetDescription>
              Cancels future scheduled PM visits and pending billing schedules.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Cancellation Reason *
              </Label>
              <Textarea
                rows={3}
                className="text-xs"
                placeholder="Customer terminated contract early..."
                value={cancelContractReason}
                onChange={(e) => setCancelContractReason(e.target.value)}
              />
            </div>
            <div className="flex items-start gap-2 rounded-xl border p-3">
              <Checkbox
                id="force-cancel-amc"
                checked={forceCancelContract}
                onCheckedChange={(v) => setForceCancelContract(Boolean(v))}
              />
              <Label
                htmlFor="force-cancel-amc"
                className="text-xs leading-snug font-normal"
              >
                Override cancellation blockers (in-flight visits, open tickets,
                or uninvoiced spares).
              </Label>
            </div>
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCancelContractOpen(false)}
            >
              Keep Contract
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={
                cancelContractMutation.isPending ||
                cancelContractReason.trim().length < 3
              }
              onClick={() => cancelContractMutation.mutate()}
            >
              {cancelContractMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Confirm Cancel
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Add / Edit Installed Asset Sheet */}
      <Sheet open={assetSheetOpen} onOpenChange={setAssetSheetOpen}>
        <SheetContent side="right" size="lg">
          <SheetHeader>
            <SheetTitle>
              {editingAsset
                ? 'Edit / Decommission Site Equipment'
                : 'Add Covered Site Equipment'}
            </SheetTitle>
            <SheetDescription>
              Register fire safety assets covered under {contract.amcNumber}.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">
                  Catalogue Item (Optional)
                </Label>
                <SearchableSelect
                  value={assetItemId}
                  onValueChange={(v) => {
                    setAssetItemId(v);
                    const found = itemsList.find((i) => i.id === v);
                    if (found && !assetName) setAssetName(found.name);
                  }}
                  options={[
                    { value: 'none', label: 'Custom / Unlisted Equipment' },
                    ...itemsList.map((i) => ({
                      value: i.id,
                      label: `${i.code} — ${i.name}`,
                    })),
                  ]}
                  placeholder="Select catalogue item..."
                  searchPlaceholder="Search catalogue..."
                  triggerClassName="h-9 text-xs"
                />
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
                  onValueChange={(v) =>
                    setAssetCategory(v as AmcAssetCategory)
                  }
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
                  className="h-9 font-mono text-xs tabular-nums"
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
                <Label className="text-xs font-semibold">
                  Serial / Model No.
                </Label>
                <Input
                  className="h-9 font-mono text-xs"
                  value={assetSerial}
                  onChange={(e) => setAssetSerial(e.target.value)}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="text-xs font-semibold">Location Tag</Label>
                <Input
                  className="h-9 text-xs"
                  placeholder="Floor 2 Stairwell"
                  value={assetLocation}
                  onChange={(e) => setAssetLocation(e.target.value)}
                />
                {siteLayout.data && siteLayout.data.structures.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1 max-h-20 overflow-y-auto">
                    {siteLayout.data.structures.flatMap((s) =>
                      s.floors.slice(0, 6).map((f) => {
                        const label = `${s.name} · ${f.name}`;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setAssetLocation(label)}
                            className="rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
                          >
                            {label}
                          </button>
                        );
                      }),
                    )}
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Warranty End Date
                </Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={assetWarrantyDate}
                  onChange={(e) => setAssetWarrantyDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Refill / Hydro-Test Due
                </Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs"
                  value={assetRefillDate}
                  onChange={(e) => setAssetRefillDate(e.target.value)}
                />
              </div>
              {editingAsset && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-xs font-semibold">Asset Status</Label>
                  <Select
                    value={assetStatus}
                    onValueChange={(v) =>
                      setAssetStatus(v as 'active' | 'decommissioned')
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active" className="text-xs">
                        Active
                      </SelectItem>
                      <SelectItem value="decommissioned" className="text-xs">
                        Decommissioned
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAssetSheetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={saveAssetMutation.isPending || !assetName.trim()}
              onClick={() => saveAssetMutation.mutate()}
            >
              {saveAssetMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {editingAsset ? 'Update Asset' : 'Save Asset'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Renew AMC Sheet */}
      <Sheet open={renewOpen} onOpenChange={setRenewOpen}>
        <SheetContent side="right" size="sm">
          <SheetHeader>
            <SheetTitle>Renew {contract.amcNumber}</SheetTitle>
            <SheetDescription>
              Creates a next-term draft AMC pre-filled with customer, site, and
              all active installed assets.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <Label className="text-xs font-semibold">
              Proposed Renewal Value (INR)
            </Label>
            <Input
              className="h-9 font-mono text-xs tabular-nums"
              value={renewValue}
              onChange={(e) => setRenewValue(e.target.value)}
            />
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRenewOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={renewMutation.isPending}
              onClick={() => renewMutation.mutate()}
            >
              {renewMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Create Renewal Draft
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Assign / Reschedule PM Visit Sheet */}
      <Sheet
        open={Boolean(assignVisitTarget)}
        onOpenChange={(o) => !o && setAssignVisitTarget(null)}
      >
        <SheetContent side="right" size="md">
          <SheetHeader>
            <SheetTitle>
              Assign / Reschedule ({assignVisitTarget?.visitNumber})
            </SheetTitle>
            <SheetDescription>
              Assign a technician, update the scheduled date (resets missed
              visits back to scheduled), and pre-attach a checking template.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Technician *</Label>
              <SearchableSelect
                value={assignTechId}
                onValueChange={setAssignTechId}
                options={usersList.map((u) => ({
                  value: u.id,
                  label: u.name,
                }))}
                placeholder="Choose technician..."
                searchPlaceholder="Search technician..."
                triggerClassName="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Scheduled Date</Label>
              <Input
                type="date"
                className="h-9 font-mono text-xs"
                value={assignScheduledDate}
                onChange={(e) => setAssignScheduledDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Checklist Template (Optional)
              </Label>
              <SearchableSelect
                value={assignTemplateId}
                onValueChange={setAssignTemplateId}
                options={[
                  { value: 'none', label: 'Standard PM Safety Check' },
                  ...templates.map((t) => ({
                    value: t.id,
                    label: `${t.code} — ${t.title}`,
                  })),
                ]}
                placeholder="Select template..."
                searchPlaceholder="Search templates..."
                triggerClassName="h-9 text-xs"
              />
            </div>
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAssignVisitTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={assignVisitMutation.isPending || !assignTechId}
              onClick={() => assignVisitMutation.mutate()}
            >
              {assignVisitMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Save Assignment
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Return PM Visit Sheet */}
      <Sheet
        open={Boolean(returnVisitTarget)}
        onOpenChange={(o) => !o && setReturnVisitTarget(null)}
      >
        <SheetContent side="right" size="sm">
          <SheetHeader>
            <SheetTitle>
              Return Visit for Rework ({returnVisitTarget?.visitNumber})
            </SheetTitle>
          </SheetHeader>
          <SheetBody className="space-y-2">
            <Label className="text-xs font-semibold">
              Rejection / Rework Remarks *
            </Label>
            <Textarea
              rows={4}
              className="text-xs"
              placeholder="Explain what needs to be re-checked or uploaded..."
              value={returnRemarks}
              onChange={(e) => setReturnRemarks(e.target.value)}
            />
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReturnVisitTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                returnVisitMutation.isPending || returnRemarks.trim().length < 3
              }
              onClick={() => returnVisitMutation.mutate()}
            >
              Return Visit
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Cancel Visit Sheet */}
      <Sheet
        open={Boolean(cancelVisitTarget)}
        onOpenChange={(o) => !o && setCancelVisitTarget(null)}
      >
        <SheetContent side="right" size="sm">
          <SheetHeader>
            <SheetTitle>
              Cancel PM Visit ({cancelVisitTarget?.visitNumber})
            </SheetTitle>
          </SheetHeader>
          <SheetBody className="space-y-2">
            <Label className="text-xs font-semibold">
              Cancellation Reason *
            </Label>
            <Textarea
              rows={3}
              className="text-xs"
              value={cancelVisitReason}
              onChange={(e) => setCancelVisitReason(e.target.value)}
            />
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCancelVisitTarget(null)}
            >
              Keep Visit
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={
                cancelVisitMutation.isPending ||
                cancelVisitReason.trim().length < 3
              }
              onClick={() => cancelVisitMutation.mutate()}
            >
              Cancel Visit
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Complete PM Visit Sheet (Sectioned Checklist Runner) */}
      <Sheet
        open={Boolean(completeVisitTarget)}
        onOpenChange={(o) => !o && setCompleteVisitTarget(null)}
      >
        <SheetContent side="right" size="2xl">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <CalendarCheck2 className="size-4 text-primary" />
              Complete PM Visit ({completeVisitTarget?.visitNumber})
            </SheetTitle>
            <SheetDescription>
              Run sectioned inspection checks, consume replacement spares, and
              upload site proof photos (PDF/JPG/PNG/WebP).
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold">
                  Checking Report Template
                </Label>
                {canManageContract && (
                  <Link
                    to="/amc/templates"
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    Manage templates →
                  </Link>
                )}
              </div>
              <SearchableSelect
                value={visitTemplateId}
                onValueChange={(id) => {
                  setVisitTemplateId(id);
                  if (id === 'none') {
                    setVisitChecklist([...STANDARD_FALLBACK_CHECKLIST]);
                  } else {
                    const tpl = templates.find((t) => t.id === id);
                    if (tpl) {
                      setVisitChecklist(
                        buildDefaultChecklistFromTemplate(tpl.items),
                      );
                    }
                  }
                }}
                options={[
                  { value: 'none', label: 'Standard PM Safety Check' },
                  ...templates.map((t) => ({
                    value: t.id,
                    label: `${t.code} — ${t.title}`,
                  })),
                ]}
                placeholder="Select checking template..."
                searchPlaceholder="Search checking templates..."
                triggerClassName="h-9 text-xs"
              />
            </div>

            {siteLayout.data && siteLayout.data.structures.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2">
                <div className="text-xs">
                  <span className="font-semibold">Site Floor Matrix:</span>{' '}
                  <span className="text-muted-foreground">
                    {siteLayout.data.summary.activeStructureCount} Structures ·{' '}
                    {siteLayout.data.summary.activeFloorCount} Floors
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-[11px]"
                  onClick={() => {
                    const existingKeys = new Set(visitChecklist.map((r) => r.itemKey));
                    const floorRows: AmcVisitChecklistResult[] =
                      siteLayout.data!.structures.flatMap((s) =>
                        s.floors.map((f) => ({
                          itemKey: `floor_${s.id.slice(0, 8)}_${f.id.slice(0, 8)}`,
                          title: `[${s.name} · ${f.name}] Fire safety & equipment inspection`,
                          status: 'pass' as const,
                          sectionTitle: s.name,
                          isMandatory: false,
                        })),
                      ).filter((r) => !existingKeys.has(r.itemKey));
                    if (floorRows.length === 0) {
                      toast.info('All site floors are already included in this checklist.');
                      return;
                    }
                    setVisitChecklist((prev) => [...prev, ...floorRows]);
                    toast.success(`Added ${floorRows.length} floor inspection items.`);
                  }}
                >
                  + Add Site Floors to Checklist
                </Button>
              </div>
            )}

            <SectionedChecklistRunner
              results={visitChecklist}
              templateItems={activeCompleteTemplateItems}
              onChange={setVisitChecklist}
            />

            {completeVisitTarget &&
              canConsumeSpares &&
              contract.status === 'active' && (
                <SpareConsumerFields
                  contractId={contract.id}
                  contractType={contract.contractType}
                  target={{ visitId: completeVisitTarget.id }}
                  warehouses={warehousesList}
                  items={itemsList}
                  resetKey={`visit-${completeVisitTarget.id}`}
                />
              )}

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
                  Site Photos / Signed Sheet (PDF/JPG/PNG/WebP)
                </Label>
                <label className="flex h-9 cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-xs text-muted-foreground transition-colors hover:bg-muted/30">
                  <span className="flex items-center gap-1.5 truncate">
                    <Upload className="size-3.5 text-primary" />
                    {visitPhotos.length > 0
                      ? `${visitPhotos.length} file${visitPhotos.length === 1 ? '' : 's'} attached`
                      : 'Attach photos or signed report…'}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) =>
                      setVisitPhotos(Array.from(e.target.files ?? []))
                    }
                  />
                </label>
                {visitPhotos.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {visitPhotos.map((file, idx) => (
                      <Badge
                        key={`${file.name}-${idx}`}
                        variant="secondary"
                        className="gap-1 text-xs"
                      >
                        <span className="max-w-36 truncate">{file.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setVisitPhotos((prev) =>
                              prev.filter((_, i) => i !== idx),
                            )
                          }
                          aria-label={`Remove ${file.name}`}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <X className="size-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}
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
          </SheetBody>

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCompleteVisitTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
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

      {/* Log Breakdown Ticket Sheet */}
      <Sheet open={logTicketOpen} onOpenChange={setLogTicketOpen}>
        <SheetContent side="right" size="md">
          <SheetHeader>
            <SheetTitle>Log Breakdown Ticket ({contract.amcNumber})</SheetTitle>
          </SheetHeader>
          <SheetBody className="space-y-3">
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
                      Critical (2h / 8h SLA)
                    </SelectItem>
                    <SelectItem value="high" className="text-xs">
                      High (4h / 24h SLA)
                    </SelectItem>
                    <SelectItem value="medium" className="text-xs">
                      Medium (8h / 48h SLA)
                    </SelectItem>
                    <SelectItem value="low" className="text-xs">
                      Low (24h / 96h SLA)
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
              <SearchableSelect
                value={ticketAssetId}
                onValueChange={setTicketAssetId}
                options={[
                  { value: 'none', label: 'General Site System' },
                  ...contract.assets.map((a) => ({
                    value: a.id,
                    label: a.assetName,
                  })),
                ]}
                placeholder="Select asset..."
                searchPlaceholder="Search assets..."
                triggerClassName="h-9 text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Issue Description *
              </Label>
              <Textarea
                rows={4}
                className="text-xs"
                value={ticketIssue}
                onChange={(e) => setTicketIssue(e.target.value)}
              />
            </div>
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLogTicketOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                logTicketMutation.isPending ||
                ticketReporter.trim().length < 2 ||
                ticketIssue.trim().length < 5
              }
              onClick={() => logTicketMutation.mutate()}
            >
              Create Ticket
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Cancel Ticket Sheet */}
      <Sheet
        open={Boolean(cancelTicketTarget)}
        onOpenChange={(o) => !o && setCancelTicketTarget(null)}
      >
        <SheetContent side="right" size="sm">
          <SheetHeader>
            <SheetTitle>
              Cancel Ticket ({cancelTicketTarget?.ticketNumber})
            </SheetTitle>
          </SheetHeader>
          <SheetBody className="space-y-2">
            <Label className="text-xs font-semibold">
              Cancellation Reason *
            </Label>
            <Textarea
              rows={3}
              className="text-xs"
              value={cancelTicketReason}
              onChange={(e) => setCancelTicketReason(e.target.value)}
            />
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCancelTicketTarget(null)}
            >
              Keep Ticket
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={
                cancelTicketMutation.isPending ||
                cancelTicketReason.trim().length < 3
              }
              onClick={() => cancelTicketMutation.mutate()}
            >
              Cancel Ticket
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Resolve Ticket & Consume Spares Sheet */}
      <Sheet
        open={Boolean(resolveTicketTarget)}
        onOpenChange={(o) => !o && setResolveTicketTarget(null)}
      >
        <SheetContent side="right" size="lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Wrench className="size-4 text-primary" />
              Resolve Ticket ({resolveTicketTarget?.ticketNumber})
            </SheetTitle>
            <SheetDescription>
              Log root cause, consume replacement spares from warehouse stock,
              and submit resolution notes.
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-4">
            {resolveTicketTarget &&
              canConsumeSpares &&
              contract.status === 'active' && (
                <SpareConsumerFields
                  contractId={contract.id}
                  contractType={contract.contractType}
                  target={{ ticketId: resolveTicketTarget.id }}
                  warehouses={warehousesList}
                  items={itemsList}
                  resetKey={`ticket-${resolveTicketTarget.id}`}
                />
              )}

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
              <Label className="text-xs font-semibold">
                Resolution Notes *
              </Label>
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
          </SheetBody>

          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setResolveTicketTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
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

      {/* Dedicated Consume Spare Sheet */}
      <ConsumeSpareSheet
        open={Boolean(spareSheetTarget)}
        onOpenChange={(o) => !o && setSpareSheetTarget(null)}
        contractId={contract.id}
        contractType={contract.contractType}
        targetLabel={spareSheetTarget?.label ?? ''}
        target={spareSheetTarget?.target ?? null}
        warehouses={warehousesList}
        items={itemsList}
      />

      {/* Return Spare Sheet */}
      <Sheet
        open={Boolean(returnSpareTarget)}
        onOpenChange={(o) => !o && setReturnSpareTarget(null)}
      >
        <SheetContent side="right" size="sm">
          <SheetHeader>
            <SheetTitle>Return Spare to Warehouse</SheetTitle>
            <SheetDescription>
              Reverses {returnSpareTarget?.quantity}{' '}
              {returnSpareTarget?.unitSymbol} of {returnSpareTarget?.itemName}{' '}
              back into MAIN location stock.
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-2">
            <Label className="text-xs font-semibold">Return Reason *</Label>
            <Textarea
              rows={3}
              className="text-xs"
              placeholder="Part unused / wrong size issued..."
              value={returnSpareReason}
              onChange={(e) => setReturnSpareReason(e.target.value)}
            />
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReturnSpareTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                returnSpareMutation.isPending ||
                returnSpareReason.trim().length < 3
              }
              onClick={() => returnSpareMutation.mutate()}
            >
              {returnSpareMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Return Stock
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Generate Invoice Sheet (Installment or Standalone Unbilled Spares) */}
      <Sheet
        open={Boolean(invoiceScheduleTarget) || invoiceSparesMode}
        onOpenChange={(o) => {
          if (!o) {
            setInvoiceScheduleTarget(null);
            setInvoiceSparesMode(false);
          }
        }}
      >
        <SheetContent side="right" size="md">
          <SheetHeader>
            <SheetTitle>
              {invoiceSparesMode
                ? `Invoice Unbilled Spares (${unbilledSparesCount})`
                : `Generate Finance Invoice (Installment #${invoiceScheduleTarget?.installmentNumber})`}
            </SheetTitle>
            <SheetDescription>
              {invoiceSparesMode
                ? 'Creates a standalone draft Customer Invoice containing all unbilled non-comprehensive spare consumptions.'
                : `Creates a draft Customer Invoice combining installment (${
                    invoiceScheduleTarget
                      ? formatAmcInr(invoiceScheduleTarget.amount)
                      : ''
                  }) plus any unbilled non-comprehensive spares.`}
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Tax %</Label>
                <Input
                  className="h-9 font-mono text-xs"
                  value={invoiceTaxPct}
                  onChange={(e) => setInvoiceTaxPct(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">SAC / HSN</Label>
                <Input
                  className="h-9 font-mono text-xs"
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
              <AlertDescription className="text-xs">
                Once created, review and issue this invoice from Finance →
                Invoices (non-admin independent approval enforced).
              </AlertDescription>
            </Alert>
          </SheetBody>
          <SheetFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setInvoiceScheduleTarget(null);
                setInvoiceSparesMode(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={generateInvoiceMutation.isPending}
              onClick={() => generateInvoiceMutation.mutate()}
            >
              {generateInvoiceMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Create Draft Invoice
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Site Building Layout Drawer */}
      <Sheet open={layoutSheetOpen} onOpenChange={setLayoutSheetOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col p-0 sm:max-w-3xl lg:max-w-4xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4">
            <SheetTitle className="text-base">
              Site Building Layout — {contract.siteName}
            </SheetTitle>
            <SheetDescription className="text-xs">
              Configure structures, towers, and floors for floor-matrix PM inspections and asset tagging.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <SiteLayoutBuilder mode="live" siteId={contract.siteId} />
          </div>
          <SheetFooter className="shrink-0 border-t border-border bg-card px-6 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLayoutSheetOpen(false)}
            >
              Close
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </main>
  );
}
