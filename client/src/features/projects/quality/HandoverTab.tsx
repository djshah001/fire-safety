import type { ReactNode } from 'react';
import { useState } from 'react';
import { isAxiosError } from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  FileCheck2,
  FileText,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage, isStaleVersionError } from '@/api/client';
import { ConcurrencyConflictDialog } from '@/components/feedback/ConcurrencyConflictDialog';
import { CreateAmcFromProjectDialog } from '@/features/amc/CreateAmcFromProjectDialog';
import {
  certifyOperationalCompletion,
  closureReadinessQueryOptions,
  decideHandoverLd,
  executeCommercialClosure,
  projectHandoverQueryOptions,
  reviewHandoverDocument,
  updateClearanceCertificate,
  updateCompletionDocument,
  updateNocCertificate,
  waiveHandoverDocument,
  type HandoverDocStatus,
} from '@/api/quality';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { projectPrivateFileDownloadUrl } from '@/api/projects';
import { PrivateProjectFileInput } from '../components/PrivateProjectFileInput';
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';

const docStatusBadges: Record<
  HandoverDocStatus,
  { label: string; tone: SemanticTone }
> = {
  pending: { label: 'Pending', tone: 'neutral' },
  uploaded: { label: 'Uploaded (Review Needed)', tone: 'attention' },
  pending_review: { label: 'Pending Review', tone: 'attention' },
  accepted: { label: 'Accepted & Verified', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  waived: { label: 'Waived', tone: 'neutral' },
};

function StatutoryDocCard({
  icon,
  title,
  description,
  status,
  fields,
  fileUrl,
  fileLinkLabel,
  actionLabel,
  onAction,
  disabled,
  canReview,
  onReview,
  onWaive,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  status: HandoverDocStatus;
  fields: Array<{ label: string; value?: string | null; mono?: boolean }>;
  fileUrl?: string | null;
  fileLinkLabel: string;
  actionLabel: string;
  onAction: () => void;
  disabled?: boolean;
  canReview?: boolean;
  onReview?: (decision: 'accepted' | 'rejected') => void;
  onWaive?: () => void;
}) {
  const badge = docStatusBadges[status] ?? { label: status, tone: 'neutral' as SemanticTone };
  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
            {icon}
            {title}
          </CardTitle>
          <Badge
            variant="outline"
            className={cn(
              'shrink-0 rounded-md px-2 py-0.5 text-xs font-medium',
              SEMANTIC_BADGE_CLASSES[badge.tone],
            )}
          >
            {badge.label}
          </Badge>
        </div>
        <CardDescription className="text-xs">{description}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="space-y-1.5 rounded-md border bg-muted/30 p-2.5 text-xs">
          {fields.map((field) => (
            <p key={field.label}>
              <span className="font-medium text-muted-foreground">
                {field.label}:{' '}
              </span>
              <span
                className={cn(
                  field.mono && 'font-mono tabular-nums',
                  field.value ? 'font-semibold text-foreground' : 'text-muted-foreground',
                )}
              >
                {field.value ?? 'Not provided'}
              </span>
            </p>
          ))}
          {fileUrl && (
            <p className="pt-1">
              <a
                href={fileUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                <ExternalLink className="size-3" />
                {fileLinkLabel}
              </a>
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8 w-full text-xs"
            disabled={disabled}
            onClick={onAction}
          >
            <Upload className="mr-1.5 size-3.5" />
            {actionLabel}
          </Button>
          {canReview && !disabled && (
            <div className="flex flex-wrap gap-1.5">
              {(status === 'uploaded' || status === 'pending_review') && onReview && (
                <>
                  <Button
                    size="sm"
                    variant="default"
                    className="h-7 flex-1 text-xs"
                    onClick={() => onReview('accepted')}
                  >
                    <Check className="mr-1 size-3" />
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    className="h-7 flex-1 text-xs"
                    onClick={() => onReview('rejected')}
                  >
                    <X className="mr-1 size-3" />
                    Reject
                  </Button>
                </>
              )}
              {status !== 'accepted' && status !== 'waived' && onWaive && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs text-amber-700 dark:text-amber-400"
                  onClick={onWaive}
                >
                  <Ban className="mr-1 size-3" />
                  Waive
                </Button>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function HandoverTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const canCreateAmc =
    userQuery.data?.permissions.includes('system.access.all') ||
    userQuery.data?.permissions.includes('amc.contract.manage');
  const canReviewHandover =
    userQuery.data?.permissions.includes('system.access.all') ||
    userQuery.data?.permissions.includes('quality.inspection.approve') ||
    userQuery.data?.permissions.includes('project.closure.exception');
  const canClosureException =
    userQuery.data?.permissions.includes('system.access.all') ||
    userQuery.data?.permissions.includes('project.closure.exception');

  // Dialogs
  const [isClearanceOpen, setIsClearanceOpen] = useState(false);
  const [isNocOpen, setIsNocOpen] = useState(false);
  const [isCompDocOpen, setIsCompDocOpen] = useState(false);
  const [isCertifyOpen, setIsCertifyOpen] = useState(false);
  const [confirmLeftoverSiteStock, setConfirmLeftoverSiteStock] = useState(false);
  const [certifyMaterialError, setCertifyMaterialError] = useState<{
    code: string;
    message: string;
    details?: {
      unverifiedDcsCount?: number;
      dispatchedDcsCount?: number;
      discrepancyPendingCount?: number;
      pendingSiteReturnsCount?: number;
      dcNumbers?: string[];
      leftoverSiteQty?: string;
      leftoverSiteItems?: Array<{
        itemCode: string;
        itemName: string;
        unitSymbol: string;
        quantityOnHand: string;
      }>;
    };
  } | null>(null);
  const [isCommercialOpen, setIsCommercialOpen] = useState(false);
  const [isCreateAmcOpen, setIsCreateAmcOpen] = useState(false);
  const [waiveDocTarget, setWaiveDocTarget] = useState<'clearance' | 'noc' | 'completion' | null>(null);
  const [waiveDocReason, setWaiveDocReason] = useState('');
  const [ldDecisionOpen, setLdDecisionOpen] = useState<'confirmed' | 'waived' | null>(null);
  const [ldAmountInput, setLdAmountInput] = useState('');
  const [ldNotesInput, setLdNotesInput] = useState('');
  const [conflictOpen, setConflictOpen] = useState(false);

  // Clearance form
  const [clrNum, setClrNum] = useState('');
  const [clrIssuer, setClrIssuer] = useState('');
  const [clrDate, setClrDate] = useState(new Date().toISOString().slice(0, 10));
  const [clrFileId, setClrFileId] = useState<string | null>(null);
  const [clrUrl, setClrUrl] = useState('');
  const [clrStatus, setClrStatus] = useState<HandoverDocStatus>('accepted');

  // NOC form
  const [nocNum, setNocNum] = useState('');
  const [nocIssuer, setNocIssuer] = useState('');
  const [nocDate, setNocDate] = useState(new Date().toISOString().slice(0, 10));
  const [nocExp, setNocExp] = useState('');
  const [nocFileId, setNocFileId] = useState<string | null>(null);
  const [nocUrl, setNocUrl] = useState('');
  const [nocStatus, setNocStatus] = useState<HandoverDocStatus>('accepted');

  // Completion doc form
  const [compNum, setCompNum] = useState('');
  const [compSignatory, setCompSignatory] = useState('');
  const [compDate, setCompDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [compFileId, setCompFileId] = useState<string | null>(null);
  const [compUrl, setCompUrl] = useState('');
  const [compStatus, setCompStatus] = useState<HandoverDocStatus>('accepted');

  // Operational Completion form
  const [completionNotes, setCompletionNotes] = useState('');

  // Commercial closure form
  const [commercialNotes, setCommercialNotes] = useState('');
  const [closureExceptionReason, setClosureExceptionReason] = useState('');
  const [closureExceptionCategory, setClosureExceptionCategory] = useState('');

  const handoverQuery = useQuery(projectHandoverQueryOptions(projectId));
  const closureReadinessQuery = useQuery(
    closureReadinessQueryOptions(projectId),
  );

  const clearanceMutation = useMutation({
    mutationFn: (payload: {
      clearanceCertificateNumber: string;
      clearanceCertificateIssuer: string;
      clearanceCertificateDate: string;
      clearanceCertificateFileId?: string | null;
      clearanceCertificateFileUrl?: string | null;
      clearanceCertificateStatus: HandoverDocStatus;
    }) => updateClearanceCertificate(projectId, payload),
    onSuccess: () => {
      toast.success('Clearance certificate updated');
      setIsClearanceOpen(false);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Failed to update clearance certificate'),
      );
    },
  });

  const nocMutation = useMutation({
    mutationFn: (payload: {
      nocNumber: string;
      nocIssuer: string;
      nocDate: string;
      nocExpiryDate?: string | null;
      nocFileId?: string | null;
      nocFileUrl?: string | null;
      nocStatus: HandoverDocStatus;
    }) => updateNocCertificate(projectId, payload),
    onSuccess: () => {
      toast.success('Fire Department NOC updated');
      setIsNocOpen(false);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to update NOC'));
    },
  });

  const compDocMutation = useMutation({
    mutationFn: (payload: {
      completionDocumentNumber: string;
      completionSignatoryName: string;
      completionDate: string;
      completionDocumentFileId?: string | null;
      completionDocumentFileUrl?: string | null;
      completionDocumentStatus: HandoverDocStatus;
    }) => updateCompletionDocument(projectId, payload),
    onSuccess: () => {
      toast.success('Practical completion document updated');
      setIsCompDocOpen(false);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Failed to update completion document'),
      );
    },
  });

  const certifyMutation = useMutation({
    mutationFn: (payload: {
      completionNotes?: string | null;
      confirmLeftoverSiteStock?: boolean;
    }) => certifyOperationalCompletion(projectId, payload),
    onSuccess: () => {
      toast.success('Operational completion certified successfully!');
      setIsCertifyOpen(false);
      setCertifyMaterialError(null);
      setConfirmLeftoverSiteStock(false);
      queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({
        queryKey: ['projects', 'boq-status', projectId],
      });
    },
    onError: (err) => {
      if (isStaleVersionError(err)) {
        setIsCertifyOpen(false);
        setConflictOpen(true);
        return;
      }
      if (isAxiosError(err)) {
        const apiErr = (err.response?.data as { error?: { code?: string; message?: string; details?: Record<string, unknown> } } | undefined)?.error;
        if (
          apiErr?.code === 'PROJECT_CLOSURE_BLOCKED' ||
          apiErr?.code === 'LEFTOVER_SITE_STOCK_CONFIRMATION_REQUIRED'
        ) {
          setCertifyMaterialError({
            code: apiErr.code,
            message: apiErr.message ?? 'Operational completion is blocked by open site material items.',
            details: apiErr.details as never,
          });
          return;
        }
      }
      toast.error(
        getApiErrorMessage(err, 'Failed to certify operational completion'),
      );
    },
  });

  const commercialMutation = useMutation({
    mutationFn: (payload: {
      commercialClosureNotes?: string | null;
      closureExceptionReason?: string | null;
      closureExceptionCategory?: string | null;
    }) => executeCommercialClosure(projectId, payload),
    onSuccess: () => {
      toast.success('Commercial closure finalized');
      setIsCommercialOpen(false);
      setClosureExceptionReason('');
      setClosureExceptionCategory('');
      queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Failed to execute commercial closure'),
      );
    },
  });

  const reviewDocMutation = useMutation({
    mutationFn: (payload: {
      docType: 'clearance' | 'noc' | 'completion';
      decision: 'accepted' | 'rejected';
    }) =>
      reviewHandoverDocument(projectId, payload.docType, {
        decision: payload.decision,
      }),
    onSuccess: (_, vars) => {
      toast.success(
        vars.decision === 'accepted'
          ? 'Statutory document verified & accepted'
          : 'Statutory document rejected',
      );
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'handover'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to review statutory document'));
    },
  });

  const waiveDocMutation = useMutation({
    mutationFn: (payload: {
      docType: 'clearance' | 'noc' | 'completion';
      waiverReason: string;
    }) =>
      waiveHandoverDocument(projectId, payload.docType, {
        waiverReason: payload.waiverReason,
      }),
    onSuccess: () => {
      toast.success('Statutory document waiver recorded');
      setWaiveDocTarget(null);
      setWaiveDocReason('');
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'handover'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to waive statutory document'));
    },
  });

  const ldDecisionMutation = useMutation({
    mutationFn: (payload: {
      ldDecision: 'confirmed' | 'waived';
      ldAmount?: string;
      ldNotes?: string;
    }) => decideHandoverLd(projectId, payload),
    onSuccess: () => {
      toast.success('Liquidated damages decision saved');
      setLdDecisionOpen(null);
      setLdNotesInput('');
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'handover'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to save LD decision'));
    },
  });

  const handover = handoverQuery.data;

  const handleOpenClearance = () => {
    setClrNum(handover?.clearanceCertificateNumber ?? '');
    setClrIssuer(handover?.clearanceCertificateIssuer ?? '');
    setClrDate(
      handover?.clearanceCertificateDate ??
        new Date().toISOString().slice(0, 10),
    );
    setClrFileId(handover?.clearanceCertificateFileId ?? null);
    setClrUrl(handover?.clearanceCertificateFileUrl ?? '');
    setClrStatus(handover?.clearanceCertificateStatus ?? 'accepted');
    setIsClearanceOpen(true);
  };

  const handleOpenNoc = () => {
    setNocNum(handover?.nocNumber ?? '');
    setNocIssuer(handover?.nocIssuer ?? '');
    setNocDate(handover?.nocDate ?? new Date().toISOString().slice(0, 10));
    setNocExp(handover?.nocExpiryDate ?? '');
    setNocFileId(handover?.nocFileId ?? null);
    setNocUrl(handover?.nocFileUrl ?? '');
    setNocStatus(handover?.nocStatus ?? 'accepted');
    setIsNocOpen(true);
  };

  const handleOpenCompDoc = () => {
    setCompNum(handover?.completionDocumentNumber ?? '');
    setCompSignatory(handover?.completionSignatoryName ?? '');
    setCompDate(
      handover?.completionDate ?? new Date().toISOString().slice(0, 10),
    );
    setCompFileId(handover?.completionDocumentFileId ?? null);
    setCompUrl(handover?.completionDocumentFileUrl ?? '');
    setCompStatus(handover?.completionDocumentStatus ?? 'accepted');
    setIsCompDocOpen(true);
  };

  if (!handover) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-full rounded-md" />
        <Skeleton className="h-36 w-full rounded-md" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-56 rounded-md" />
          <Skeleton className="h-56 rounded-md" />
          <Skeleton className="h-56 rounded-md" />
        </div>
      </div>
    );
  }

  const isOperationallyComplete =
    handover.status === 'operationally_complete' ||
    handover.status === 'closed';
  const isCommerciallyClosed = handover.status === 'closed';
  const isReconciledClean = Boolean(
    isOperationallyComplete &&
      closureReadinessQuery.data &&
      !closureReadinessQuery.data.hasBlockers,
  );

  const clrAccepted =
    handover.clearanceCertificateStatus === 'accepted' ||
    handover.clearanceCertificateStatus === 'waived';
  const nocAccepted =
    handover.nocStatus === 'accepted' || handover.nocStatus === 'waived';
  const compAccepted =
    handover.completionDocumentStatus === 'accepted' ||
    handover.completionDocumentStatus === 'waived';
  const snagsClear = handover.unresolvedCriticalMajorCount === 0;
  const gateClear = handover.qualityGate ? handover.qualityGate.isClear : snagsClear;

  const readinessCompletedCount =
    Number(clrAccepted) + Number(nocAccepted) + Number(compAccepted) + Number(gateClear);
  const readinessTotalCount = 4;
  const readinessPercent = Math.round((readinessCompletedCount / readinessTotalCount) * 100);

  const certifyMissingReasons: string[] = [];
  if (!clrAccepted) certifyMissingReasons.push('Fire Clearance Certificate not accepted');
  if (!nocAccepted) certifyMissingReasons.push('Fire Department NOC not accepted');
  if (!compAccepted) certifyMissingReasons.push('Practical Completion Document not accepted');
  if (handover.unresolvedCriticalMajorCount > 0) {
    certifyMissingReasons.push(
      `${handover.unresolvedCriticalMajorCount} open Critical/Major punch item(s)`,
    );
  }
  if (handover.qualityGate && !handover.qualityGate.isClear) {
    if (handover.qualityGate.openFailedInspections.length > 0) {
      certifyMissingReasons.push(
        `${handover.qualityGate.openFailedInspections.length} failed inspection(s) unresolved`,
      );
    }
    if (handover.qualityGate.unreplacedRejectedTestReports.length > 0) {
      certifyMissingReasons.push(
        `${handover.qualityGate.unreplacedRejectedTestReports.length} rejected test report(s) awaiting retest`,
      );
    }
    if (handover.qualityGate.missingRequiredTestTypes.length > 0) {
      certifyMissingReasons.push(
        `Missing verified commissioning tests: ${handover.qualityGate.missingRequiredTestTypes.join(', ')}`,
      );
    }
  }
  const certifyDisabledTooltip =
    certifyMissingReasons.length > 0
      ? certifyMissingReasons.join(' · ')
      : null;

  const closureDisabledTooltip = !isOperationallyComplete
    ? 'Certify Operational Completion before closing the project commercially.'
    : closureReadinessQuery.data?.hasBlockers && !canClosureException
      ? 'Resolve all open POs, challans, leftover site stock, and unpaid invoices (or use management exception permission) before closing.'
      : null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold tracking-tight">
          Handover & Statutory Compliance
        </h2>
        <p className="text-xs text-muted-foreground">
          Mandatory statutory evidence: Fire Dept Clearance, NOC, and Practical
          Completion Document.
        </p>
      </div>

      {/* 3-Step Closure Progress Strip */}
      <div className="grid gap-2 rounded-md border bg-card p-3 sm:grid-cols-3">
        <div
          className={cn(
            'flex items-center justify-between rounded-md border px-3 py-2 text-xs',
            isOperationallyComplete
              ? 'border-border bg-muted/40 text-foreground'
              : 'border-border bg-background text-foreground',
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            {isOperationallyComplete ? (
              <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <ShieldAlert className="size-4 text-muted-foreground" />
            )}
            <span>1. Statutory Gates</span>
          </span>
          <ChevronRight className="hidden size-3.5 text-muted-foreground sm:block" />
        </div>

        <div
          className={cn(
            'flex items-center justify-between rounded-md border px-3 py-2 text-xs',
            isCommerciallyClosed || isReconciledClean
              ? 'border-border bg-muted/40 text-foreground'
              : isOperationallyComplete
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-border bg-muted/20 text-muted-foreground',
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            {isCommerciallyClosed || isReconciledClean ? (
              <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertTriangle className="size-4 text-muted-foreground" />
            )}
            <span>2. Pre-Closure Reconciliation</span>
          </span>
          <ChevronRight className="hidden size-3.5 text-muted-foreground sm:block" />
        </div>

        <div
          className={cn(
            'flex items-center justify-between rounded-md border px-3 py-2 text-xs',
            isCommerciallyClosed
              ? 'border-border bg-muted/40 text-foreground'
              : 'border-border bg-muted/20 text-muted-foreground',
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            {isCommerciallyClosed ? (
              <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Lock className="size-4 text-muted-foreground" />
            )}
            <span>3. Commercial Closure</span>
          </span>
        </div>
      </div>

      {/* Operational Completion Readiness Banner */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                {isOperationallyComplete ? (
                  <CheckCircle2 className="size-5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <ShieldAlert className="size-5 text-primary" />
                )}
                Operational Completion Gate
              </CardTitle>
              <CardDescription className="text-xs">
                {isOperationallyComplete
                  ? `Certified operationally complete on ${new Date(handover.operationalCompletionDate!).toLocaleDateString()}`
                  : 'All 3 statutory certificates must be accepted and all critical/major snags resolved.'}
              </CardDescription>
            </div>

            {!isOperationallyComplete ? (
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button
                        size="sm"
                        className="h-8 gap-1.5 text-xs"
                        disabled={
                          !handover.isReadyForOperationalCompletion ||
                          certifyMutation.isPending
                        }
                        onClick={() => setIsCertifyOpen(true)}
                      >
                        <ShieldCheck className="size-4" />
                        Certify Operational Completion
                      </Button>
                    </span>
                  </TooltipTrigger>
                  {certifyDisabledTooltip && !handover.isReadyForOperationalCompletion && (
                    <TooltipContent className="max-w-xs text-xs">
                      {certifyDisabledTooltip}
                    </TooltipContent>
                  )}
                </Tooltip>
              </TooltipProvider>
            ) : (
              canCreateAmc && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => setIsCreateAmcOpen(true)}
                >
                  <ShieldCheck className="size-4 text-primary" />
                  Create AMC Contract
                </Button>
              )
            )}
          </div>
        </CardHeader>

        <CardContent>
          <div className="mb-3 space-y-1.5 rounded-md border border-border bg-muted/30 p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">
                Handover Readiness Checklist ({readinessCompletedCount}/{readinessTotalCount} gates satisfied)
              </span>
              <span className="font-mono font-semibold tabular-nums text-primary">
                {readinessPercent}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={readinessPercent}
              aria-label="Handover statutory readiness"
              className="h-2 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn(
                  'h-full transition-all duration-300',
                  readinessPercent === 100 ? 'bg-emerald-600' : 'bg-primary',
                )}
                style={{ width: `${readinessPercent}%` }}
              />
            </div>
          </div>

          <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex items-center gap-2 rounded-md border bg-background p-2.5">
              {handover.clearanceCertificateStatus === 'accepted' ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="size-4 shrink-0 text-amber-500" />
              )}
              <div>
                <p className="font-semibold">Clearance Certificate</p>
                <p className="capitalize text-muted-foreground">
                  {handover.clearanceCertificateStatus}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-md border bg-background p-2.5">
              {handover.nocStatus === 'accepted' ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="size-4 shrink-0 text-amber-500" />
              )}
              <div>
                <p className="font-semibold">Fire Department NOC</p>
                <p className="capitalize text-muted-foreground">
                  {handover.nocStatus}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-md border bg-background p-2.5">
              {handover.completionDocumentStatus === 'accepted' ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="size-4 shrink-0 text-amber-500" />
              )}
              <div>
                <p className="font-semibold">Completion Document</p>
                <p className="capitalize text-muted-foreground">
                  {handover.completionDocumentStatus}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 rounded-md border bg-background p-2.5">
              {handover.unresolvedCriticalMajorCount === 0 ? (
                <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="size-4 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <div>
                <p className="font-semibold">Punch List Quality Gate</p>
                <p className="font-mono tabular-nums text-muted-foreground">
                  {handover.unresolvedCriticalMajorCount === 0
                    ? '0 critical/major snags'
                    : `${handover.unresolvedCriticalMajorCount} open critical/major`}
                </p>
              </div>
            </div>
          </div>

          {handover.qualityGate && !handover.qualityGate.isClear && (
            <Alert variant="destructive" className="mt-3">
              <AlertTriangle className="size-4" />
              <AlertTitle className="text-xs font-semibold">
                Quality Gate Blockers
              </AlertTitle>
              <AlertDescription className="space-y-1 text-xs">
                {handover.qualityGate.openFailedInspections.length > 0 && (
                  <p>
                    Failed inspections:{' '}
                    {handover.qualityGate.openFailedInspections
                      .map((i) => i.inspectionNumber)
                      .join(', ')}
                  </p>
                )}
                {handover.qualityGate.unreplacedRejectedTestReports.length > 0 && (
                  <p>
                    Rejected test reports needing passing re-test:{' '}
                    {handover.qualityGate.unreplacedRejectedTestReports
                      .map((t) => `${t.reportNumber} (${t.testType})`)
                      .join(', ')}
                  </p>
                )}
                {handover.qualityGate.missingRequiredTestTypes.length > 0 && (
                  <p>
                    Missing required verified protocols:{' '}
                    {handover.qualityGate.missingRequiredTestTypes.join(', ')}
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {handover.isLocked && (
            <Alert className="mt-3">
              <Lock className="size-4 text-muted-foreground" />
              <AlertTitle className="text-xs font-semibold">
                Handover Documents Locked
              </AlertTitle>
              <AlertDescription className="text-xs">
                Statutory certificates are immutable after operational completion
                certification.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {handover.suggestedLd &&
        (handover.suggestedLd.applicable ||
          (handover.ldDecision && handover.ldDecision !== 'pending')) && (
          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-semibold">
                    Liquidated Damages (LD) Assessment
                  </CardTitle>
                  <CardDescription className="font-mono text-xs tabular-nums">
                    Delay: {handover.suggestedLd.delayDays}d (
                    {handover.suggestedLd.delayWeeks} weeks) · Suggested LD: ₹
                    {Number(handover.suggestedLd.suggestedLdAmount).toLocaleString(
                      'en-IN',
                    )}{' '}
                    (Cap ₹
                    {Number(handover.suggestedLd.cappedAmount).toLocaleString(
                      'en-IN',
                    )}
                    )
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-md px-2 py-0.5 text-xs font-medium capitalize',
                      handover.ldDecision === 'confirmed'
                        ? SEMANTIC_BADGE_CLASSES.danger
                        : handover.ldDecision === 'waived'
                          ? SEMANTIC_BADGE_CLASSES.success
                          : SEMANTIC_BADGE_CLASSES.attention,
                    )}
                  >
                    LD {handover.ldDecision ?? 'pending'}
                    {handover.ldAmount ? `: ₹${handover.ldAmount}` : ''}
                  </Badge>
                  {canClosureException &&
                    (!handover.ldDecision ||
                      handover.ldDecision === 'pending') && (
                      <>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-7 text-xs"
                          onClick={() => {
                            setLdAmountInput(
                              handover.suggestedLd?.suggestedLdAmount ?? '0',
                            );
                            setLdNotesInput('');
                            setLdDecisionOpen('confirmed');
                          }}
                        >
                          Confirm LD
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => {
                            setLdAmountInput('0');
                            setLdNotesInput('');
                            setLdDecisionOpen('waived');
                          }}
                        >
                          Waive LD
                        </Button>
                      </>
                    )}
                </div>
              </div>
            </CardHeader>
          </Card>
        )}

      {/* The 3 Statutory Documents */}
      <div className="grid gap-4 md:grid-cols-3">
        <StatutoryDocCard
          icon={<FileCheck2 className="size-4 text-primary" />}
          title="1. Clearance Certificate"
          description="Statutory fire department site clearance inspection certificate."
          status={handover.clearanceCertificateStatus}
          fields={[
            {
              label: 'Number',
              value: handover.clearanceCertificateNumber,
              mono: true,
            },
            { label: 'Issuer', value: handover.clearanceCertificateIssuer },
            {
              label: 'Date',
              value: handover.clearanceCertificateDate,
              mono: true,
            },
          ]}
          fileUrl={
            handover.clearanceCertificateFileId
              ? projectPrivateFileDownloadUrl(projectId, handover.clearanceCertificateFileId)
              : handover.clearanceCertificateFileUrl
          }
          fileLinkLabel="View Certificate File"
          actionLabel="Update Certificate"
          disabled={Boolean(handover.isLocked)}
          canReview={canReviewHandover}
          onReview={(decision) =>
            reviewDocMutation.mutate({ docType: 'clearance', decision })
          }
          onWaive={() => {
            setWaiveDocReason('');
            setWaiveDocTarget('clearance');
          }}
          onAction={handleOpenClearance}
        />

        <StatutoryDocCard
          icon={<Building2 className="size-4 text-primary" />}
          title="2. Fire Dept NOC"
          description="Official Fire Department No Objection Certificate (NOC)."
          status={handover.nocStatus}
          fields={[
            { label: 'NOC Number', value: handover.nocNumber, mono: true },
            { label: 'Authority', value: handover.nocIssuer },
            { label: 'Issued', value: handover.nocDate, mono: true },
            ...(handover.nocExpiryDate
              ? [
                  {
                    label: 'Valid Till',
                    value: handover.nocExpiryDate,
                    mono: true,
                  },
                ]
              : []),
          ]}
          fileUrl={
            handover.nocFileId
              ? projectPrivateFileDownloadUrl(projectId, handover.nocFileId)
              : handover.nocFileUrl
          }
          fileLinkLabel="View NOC Document"
          actionLabel="Update NOC"
          disabled={Boolean(handover.isLocked)}
          canReview={canReviewHandover}
          onReview={(decision) =>
            reviewDocMutation.mutate({ docType: 'noc', decision })
          }
          onWaive={() => {
            setWaiveDocReason('');
            setWaiveDocTarget('noc');
          }}
          onAction={handleOpenNoc}
        />

        <StatutoryDocCard
          icon={<FileText className="size-4 text-primary" />}
          title="3. Completion Document"
          description="Client-accepted practical completion handover certificate."
          status={handover.completionDocumentStatus}
          fields={[
            {
              label: 'Document Number',
              value: handover.completionDocumentNumber,
              mono: true,
            },
            {
              label: 'Client Signatory',
              value: handover.completionSignatoryName,
            },
            {
              label: 'Completion Date',
              value: handover.completionDate,
              mono: true,
            },
          ]}
          fileUrl={
            handover.completionDocumentFileId
              ? projectPrivateFileDownloadUrl(projectId, handover.completionDocumentFileId)
              : handover.completionDocumentFileUrl
          }
          fileLinkLabel="View Signed Handover"
          actionLabel="Update Completion Doc"
          disabled={Boolean(handover.isLocked)}
          canReview={canReviewHandover}
          onReview={(decision) =>
            reviewDocMutation.mutate({ docType: 'completion', decision })
          }
          onWaive={() => {
            setWaiveDocReason('');
            setWaiveDocTarget('completion');
          }}
          onAction={handleOpenCompDoc}
        />
      </div>

      {/* Commercial Closure Card (Independent) */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Lock className="size-4 text-muted-foreground" />
                Commercial Settlement & Final Closure
              </CardTitle>
              <CardDescription className="text-xs">
                Commercial settlement proceeds independently following
                operational handover.
              </CardDescription>
            </div>

            {isCommerciallyClosed ? (
              <Badge
                variant="outline"
                className={cn(
                  'px-2.5 py-0.5 text-xs font-medium',
                  SEMANTIC_BADGE_CLASSES.success,
                )}
              >
                Commercially Closed
              </Badge>
            ) : (
              <TooltipProvider delayDuration={150}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button
                        size="sm"
                        className="h-8 text-xs"
                        variant="secondary"
                        disabled={
                          !isOperationallyComplete || commercialMutation.isPending
                        }
                        onClick={() => setIsCommercialOpen(true)}
                      >
                        Execute Commercial Closure
                      </Button>
                    </span>
                  </TooltipTrigger>
                  {closureDisabledTooltip && !isOperationallyComplete && (
                    <TooltipContent className="max-w-xs text-xs">
                      {closureDisabledTooltip}
                    </TooltipContent>
                  )}
                </Tooltip>
              </TooltipProvider>
            )}
          </div>
        </CardHeader>

        {!isCommerciallyClosed && closureReadinessQuery.data && (
          <CardContent className="space-y-3 border-t pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Pre-Closure Reconciliation Checklist
              </span>
              <Badge
                variant="outline"
                className={cn(
                  'rounded-md px-2 py-0.5 text-xs',
                  closureReadinessQuery.data.hasBlockers
                    ? SEMANTIC_BADGE_CLASSES.danger
                    : SEMANTIC_BADGE_CLASSES.success,
                )}
              >
                {closureReadinessQuery.data.hasBlockers
                  ? 'Reconciliation Blockers Found'
                  : 'Clear for Commercial Closure'}
              </Badge>
            </div>
            <div className="grid gap-2.5 text-xs md:grid-cols-3">
              <div className="space-y-1 rounded-md border p-2.5">
                <div className="flex items-center justify-between font-medium">
                  <span>Open Purchase Orders</span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-md font-mono text-xs tabular-nums',
                      closureReadinessQuery.data.openPurchaseOrders.length > 0
                        ? SEMANTIC_BADGE_CLASSES.danger
                        : SEMANTIC_BADGE_CLASSES.neutral,
                    )}
                  >
                    {closureReadinessQuery.data.openPurchaseOrders.length}
                  </Badge>
                </div>
                {closureReadinessQuery.data.openPurchaseOrders.length > 0 && (
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {closureReadinessQuery.data.openPurchaseOrders
                      .map((po) => po.poNumber)
                      .join(', ')}
                  </p>
                )}
                <Link
                  to="/procurement/purchase-orders"
                  className="inline-block text-primary hover:underline"
                >
                  Open Purchase Orders →
                </Link>
              </div>
              <div className="space-y-1 rounded-md border p-2.5">
                <div className="flex items-center justify-between font-medium">
                  <span>Unverified / Discrepant DCs</span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-md font-mono text-xs tabular-nums',
                      closureReadinessQuery.data.unverifiedDeliveryChallans
                        .length > 0
                        ? SEMANTIC_BADGE_CLASSES.danger
                        : SEMANTIC_BADGE_CLASSES.neutral,
                    )}
                  >
                    {
                      closureReadinessQuery.data.unverifiedDeliveryChallans
                        .length
                    }
                  </Badge>
                </div>
                {closureReadinessQuery.data.unverifiedDeliveryChallans.length >
                  0 && (
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {closureReadinessQuery.data.unverifiedDeliveryChallans
                      .map((dc) => dc.dcNumber)
                      .join(', ')}
                  </p>
                )}
                <Link
                  to={`/projects/${projectId}?tab=materials`}
                  className="inline-block text-primary hover:underline"
                >
                  Inspect Site Materials →
                </Link>
              </div>
              <div className="space-y-1 rounded-md border p-2.5">
                <div className="flex items-center justify-between font-medium">
                  <span>Leftover Project Site Stock</span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-md font-mono text-xs tabular-nums',
                      closureReadinessQuery.data.leftoverSiteStock.length > 0
                        ? SEMANTIC_BADGE_CLASSES.danger
                        : SEMANTIC_BADGE_CLASSES.neutral,
                    )}
                  >
                    {closureReadinessQuery.data.leftoverSiteStock.length}
                  </Badge>
                </div>
                {closureReadinessQuery.data.leftoverSiteStock.length > 0 && (
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {closureReadinessQuery.data.leftoverSiteStock
                      .map((s) => `${s.itemCode} (${s.quantityOnHand})`)
                      .join(', ')}
                  </p>
                )}
                <Link
                  to={`/projects/${projectId}?tab=materials`}
                  className="inline-block text-primary hover:underline"
                >
                  Reconcile / Return Stock →
                </Link>
              </div>
              <div className="space-y-1 rounded-md border p-2.5">
                <div className="flex items-center justify-between font-medium">
                  <span>Unpaid Customer Invoices</span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-md font-mono text-xs tabular-nums',
                      (closureReadinessQuery.data.unpaidCustomerInvoices?.length ??
                        0) > 0
                        ? SEMANTIC_BADGE_CLASSES.danger
                        : SEMANTIC_BADGE_CLASSES.neutral,
                    )}
                  >
                    {closureReadinessQuery.data.unpaidCustomerInvoices?.length ??
                      0}
                  </Badge>
                </div>
                {(closureReadinessQuery.data.unpaidCustomerInvoices?.length ??
                  0) > 0 && (
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {closureReadinessQuery.data.unpaidCustomerInvoices
                      .map((inv) => `${inv.invoiceNumber} (₹${inv.balanceDue})`)
                      .join(', ')}
                  </p>
                )}
                <Link
                  to={`/projects/${projectId}?tab=finance`}
                  className="inline-block text-primary hover:underline"
                >
                  Inspect Receivables →
                </Link>
              </div>
              <div className="space-y-1 rounded-md border p-2.5">
                <div className="flex items-center justify-between font-medium">
                  <span>Unpaid Vendor Bills</span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-md font-mono text-xs tabular-nums',
                      (closureReadinessQuery.data.unpaidVendorBills?.length ??
                        0) > 0
                        ? SEMANTIC_BADGE_CLASSES.danger
                        : SEMANTIC_BADGE_CLASSES.neutral,
                    )}
                  >
                    {closureReadinessQuery.data.unpaidVendorBills?.length ?? 0}
                  </Badge>
                </div>
                {(closureReadinessQuery.data.unpaidVendorBills?.length ?? 0) >
                  0 && (
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {closureReadinessQuery.data.unpaidVendorBills
                      .map(
                        (vb) => `${vb.billEntryNumber} (₹${vb.balanceDue})`,
                      )
                      .join(', ')}
                  </p>
                )}
                <Link
                  to={`/projects/${projectId}?tab=finance`}
                  className="inline-block text-primary hover:underline"
                >
                  Inspect Payables →
                </Link>
              </div>
              <div className="space-y-1 rounded-md border p-2.5">
                <div className="flex items-center justify-between font-medium">
                  <span>Scheduled Retention (Non-Blocking)</span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'rounded-md font-mono text-xs tabular-nums',
                      SEMANTIC_BADGE_CLASSES.neutral,
                    )}
                  >
                    {closureReadinessQuery.data.retentionReceivables?.length ?? 0}
                  </Badge>
                </div>
                {(closureReadinessQuery.data.retentionReceivables?.length ?? 0) >
                  0 && (
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {closureReadinessQuery.data.retentionReceivables
                      ?.map(
                        (r) => `${r.invoiceNumber} (₹${r.scheduledRetention})`,
                      )
                      .join(', ')}
                  </p>
                )}
              </div>
              {(closureReadinessQuery.data.overdueRetention?.length ?? 0) > 0 && (
                <div className="space-y-1 rounded-md border border-destructive/40 p-2.5">
                  <div className="flex items-center justify-between font-medium">
                    <span>Overdue Retention (Blocking)</span>
                    <Badge
                      variant="outline"
                      className={cn(
                        'rounded-md font-mono text-xs tabular-nums',
                        SEMANTIC_BADGE_CLASSES.danger,
                      )}
                    >
                      {closureReadinessQuery.data.overdueRetention?.length ?? 0}
                    </Badge>
                  </div>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {closureReadinessQuery.data.overdueRetention
                      ?.map((r) => `${r.invoiceNumber} (₹${r.retentionDue})`)
                      .join(', ')}
                  </p>
                </div>
              )}
            </div>
          </CardContent>
        )}

        {isCommerciallyClosed && (
          <CardContent className="space-y-1 text-xs text-muted-foreground">
            <p className="tabular-nums">
              Closed on{' '}
              <span className="font-mono font-medium text-foreground">
                {new Date(handover.commercialClosureDate!).toLocaleDateString()}
              </span>
              .{' '}
              {handover.commercialClosureNotes &&
                `Notes: ${handover.commercialClosureNotes}`}
            </p>
            {handover.closureExceptionReason && (
              <p className="text-amber-600 dark:text-amber-400">
                Audited Exception: {handover.closureExceptionReason}
              </p>
            )}
          </CardContent>
        )}
      </Card>

      {/* Clearance Sheet */}
      <Sheet open={isClearanceOpen} onOpenChange={setIsClearanceOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Update Fire Clearance Certificate
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record statutory fire department clearance details.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Certificate Number
              </Label>
              <Input
                className="h-9 font-mono text-sm"
                placeholder="e.g. FDC-2026-9812"
                value={clrNum}
                onChange={(e) => setClrNum(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Issuing Authority / Officer
              </Label>
              <Input
                className="h-9 text-sm"
                placeholder="e.g. Chief Fire Officer, Municipal Corp"
                value={clrIssuer}
                onChange={(e) => setClrIssuer(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Date of Issue</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={clrDate}
                  onChange={(e) => setClrDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Status</Label>
                <Select
                  value={clrStatus}
                  onValueChange={(val) =>
                    setClrStatus(val as HandoverDocStatus)
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="accepted" className="text-xs">
                      Accepted & Verified
                    </SelectItem>
                    <SelectItem value="uploaded" className="text-xs">
                      Uploaded (Pending Verification)
                    </SelectItem>
                    <SelectItem value="rejected" className="text-xs">
                      Rejected
                    </SelectItem>
                    <SelectItem value="pending" className="text-xs">
                      Pending
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <PrivateProjectFileInput
              projectId={projectId}
              category="handover_clearance"
              label="Clearance Certificate File *"
              fileId={clrFileId}
              legacyUrl={clrUrl}
              onFileIdChange={setClrFileId}
              required
            />
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setIsClearanceOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !clrNum.trim() ||
                !clrIssuer.trim() ||
                !clrFileId ||
                clearanceMutation.isPending
              }
              onClick={() => {
                clearanceMutation.mutate({
                  clearanceCertificateNumber: clrNum.trim(),
                  clearanceCertificateIssuer: clrIssuer.trim(),
                  clearanceCertificateDate: clrDate,
                  clearanceCertificateFileId: clrFileId,
                  clearanceCertificateStatus: clrStatus,
                });
              }}
            >
              {clearanceMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {clearanceMutation.isPending ? 'Saving...' : 'Save Certificate'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* NOC Sheet */}
      <Sheet open={isNocOpen} onOpenChange={setIsNocOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Update Fire Department NOC
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record Fire Department No Objection Certificate details.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">NOC Number</Label>
              <Input
                className="h-9 font-mono text-sm"
                placeholder="e.g. NOC-FIRE-2026-4410"
                value={nocNum}
                onChange={(e) => setNocNum(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Issuing Authority</Label>
              <Input
                className="h-9 text-sm"
                placeholder="e.g. State Fire Prevention Authority"
                value={nocIssuer}
                onChange={(e) => setNocIssuer(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Issue Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={nocDate}
                  onChange={(e) => setNocDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">
                  Expiry Date (Optional)
                </Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={nocExp}
                  onChange={(e) => setNocExp(e.target.value)}
                />
              </div>
            </div>
            <PrivateProjectFileInput
              projectId={projectId}
              category="handover_noc"
              label="Fire Department NOC Document *"
              fileId={nocFileId}
              legacyUrl={nocUrl}
              onFileIdChange={setNocFileId}
              required
            />
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Status</Label>
              <Select
                value={nocStatus}
                onValueChange={(val) => setNocStatus(val as HandoverDocStatus)}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="accepted" className="text-xs">
                    Accepted & Verified
                  </SelectItem>
                  <SelectItem value="uploaded" className="text-xs">
                    Uploaded (Pending Verification)
                  </SelectItem>
                  <SelectItem value="rejected" className="text-xs">
                    Rejected
                  </SelectItem>
                  <SelectItem value="pending" className="text-xs">
                    Pending
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setIsNocOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !nocNum.trim() ||
                !nocIssuer.trim() ||
                !nocFileId ||
                nocMutation.isPending
              }
              onClick={() => {
                nocMutation.mutate({
                  nocNumber: nocNum.trim(),
                  nocIssuer: nocIssuer.trim(),
                  nocDate,
                  nocExpiryDate: nocExp || null,
                  nocFileId: nocFileId,
                  nocStatus,
                });
              }}
            >
              {nocMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {nocMutation.isPending ? 'Saving...' : 'Save NOC'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Completion Doc Sheet */}
      <Sheet open={isCompDocOpen} onOpenChange={setIsCompDocOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Update Practical Completion Document
            </SheetTitle>
            <SheetDescription className="text-xs">
              Record client-signed completion document details.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Document Number</Label>
              <Input
                className="h-9 font-mono text-sm"
                placeholder="e.g. COMP-2026-ALPHA"
                value={compNum}
                onChange={(e) => setCompNum(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Client Authorized Signatory
              </Label>
              <Input
                className="h-9 text-sm"
                placeholder="e.g. Rajesh Mehta (Project Director, Alpha Corp)"
                value={compSignatory}
                onChange={(e) => setCompSignatory(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Completion Date</Label>
                <Input
                  type="date"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={compDate}
                  onChange={(e) => setCompDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Status</Label>
                <Select
                  value={compStatus}
                  onValueChange={(val) =>
                    setCompStatus(val as HandoverDocStatus)
                  }
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="accepted" className="text-xs">
                      Accepted & Verified
                    </SelectItem>
                    <SelectItem value="uploaded" className="text-xs">
                      Uploaded (Pending Verification)
                    </SelectItem>
                    <SelectItem value="rejected" className="text-xs">
                      Rejected
                    </SelectItem>
                    <SelectItem value="pending" className="text-xs">
                      Pending
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <PrivateProjectFileInput
              projectId={projectId}
              category="handover_completion"
              label="Signed Completion Document *"
              fileId={compFileId}
              legacyUrl={compUrl}
              onFileIdChange={setCompFileId}
              required
            />
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setIsCompDocOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !compNum.trim() ||
                !compSignatory.trim() ||
                !compFileId ||
                compDocMutation.isPending
              }
              onClick={() => {
                compDocMutation.mutate({
                  completionDocumentNumber: compNum.trim(),
                  completionSignatoryName: compSignatory.trim(),
                  completionDate: compDate,
                  completionDocumentFileId: compFileId,
                  completionDocumentStatus: compStatus,
                });
              }}
            >
              {compDocMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {compDocMutation.isPending ? 'Saving...' : 'Save Document'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Certify Operational Completion Dialog */}
      <Dialog
        open={isCertifyOpen}
        onOpenChange={(open) => {
          setIsCertifyOpen(open);
          if (!open) {
            setCertifyMaterialError(null);
            setConfirmLeftoverSiteStock(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Certify Operational Completion
            </DialogTitle>
            <DialogDescription className="text-xs">
              This will transition the project status to completed, lock
              statutory requirements, release unused MAIN stock reservations, and
              short-close pending MIRs.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {certifyMaterialError?.code === 'PROJECT_CLOSURE_BLOCKED' && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" />
                <AlertTitle className="text-xs font-semibold">
                  Open Site Material Transfers Must Be Closed First
                </AlertTitle>
                <AlertDescription className="space-y-1 text-xs">
                  <p>{certifyMaterialError.message}</p>
                  <p className="font-mono text-[11px]">
                    In-Transit DCs: {certifyMaterialError.details?.dispatchedDcsCount ?? 0} ·
                    Discrepancies Pending: {certifyMaterialError.details?.discrepancyPendingCount ?? 0} ·
                    Submitted Returns: {certifyMaterialError.details?.pendingSiteReturnsCount ?? 0}
                  </p>
                  {Boolean(certifyMaterialError.details?.dcNumbers?.length) && (
                    <p className="font-mono text-[11px]">
                      Challans: {certifyMaterialError.details!.dcNumbers!.join(', ')}
                    </p>
                  )}
                </AlertDescription>
              </Alert>
            )}

            {certifyMaterialError?.code === 'LEFTOVER_SITE_STOCK_CONFIRMATION_REQUIRED' && (
              <Alert className="border-amber-500/40 bg-amber-500/10">
                <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" />
                <AlertTitle className="text-xs font-semibold">
                  Unreturned Site Stock ({certifyMaterialError.details?.leftoverSiteQty ?? '0'})
                </AlertTitle>
                <AlertDescription className="space-y-2 text-xs">
                  <p>{certifyMaterialError.message}</p>
                  {Boolean(certifyMaterialError.details?.leftoverSiteItems?.length) && (
                    <ul className="space-y-0.5 font-mono text-[11px]">
                      {certifyMaterialError.details!.leftoverSiteItems!.map((item) => (
                        <li key={`${item.itemCode}-${item.itemName}`}>
                          {item.itemCode} · {item.itemName}: {Number(item.quantityOnHand).toFixed(2)} {item.unitSymbol}
                        </li>
                      ))}
                    </ul>
                  )}
                  <label className="flex cursor-pointer items-center gap-2 pt-1 font-sans text-xs font-medium text-foreground">
                    <Checkbox
                      checked={confirmLeftoverSiteStock}
                      onCheckedChange={(checked) =>
                        setConfirmLeftoverSiteStock(checked === true)
                      }
                    />
                    Confirm post-handover demobilization (site returns stay enabled after completion)
                  </label>
                </AlertDescription>
              </Alert>
            )}

            {!certifyMaterialError && (
              <Alert className="border-emerald-500/30 bg-emerald-500/5">
                <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
                <AlertTitle className="text-xs font-semibold">
                  All Verification Gates Passed
                </AlertTitle>
                <AlertDescription className="text-xs">
                  Fire Clearance, NOC, and Practical Completion certificates are
                  accepted, and 0 critical or major snags remain.
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Completion Notes (Optional)
              </Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder="Operational handover notes, client remarks..."
                value={completionNotes}
                onChange={(e) => setCompletionNotes(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setIsCertifyOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                certifyMutation.isPending ||
                (certifyMaterialError?.code ===
                  'LEFTOVER_SITE_STOCK_CONFIRMATION_REQUIRED' &&
                  !confirmLeftoverSiteStock)
              }
              onClick={() => {
                certifyMutation.mutate({
                  completionNotes: completionNotes.trim() || null,
                  confirmLeftoverSiteStock,
                });
              }}
            >
              {certifyMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {certifyMutation.isPending
                ? 'Certifying...'
                : confirmLeftoverSiteStock
                  ? 'Confirm Demobilization & Complete'
                  : 'Certify & Complete Project'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Commercial Closure Sheet */}
      <Sheet open={isCommercialOpen} onOpenChange={setIsCommercialOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Execute Commercial Closure
            </SheetTitle>
            <SheetDescription className="text-xs">
              Finalize commercial settlement and mark project commercially
              closed.
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            {closureReadinessQuery.data?.hasBlockers && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" />
                <AlertTitle className="text-xs font-semibold">
                  Open Reconciliation Blockers
                </AlertTitle>
                <AlertDescription className="space-y-1 text-xs">
                  <p className="font-mono tabular-nums">
                    Open POs:{' '}
                    {closureReadinessQuery.data.openPurchaseOrders.length} ·
                    Unverified DCs:{' '}
                    {
                      closureReadinessQuery.data.unverifiedDeliveryChallans
                        .length
                    }{' '}
                    · Leftover Site Stock:{' '}
                    {closureReadinessQuery.data.leftoverSiteStock.length} ·
                    Unpaid Invoices:{' '}
                    {closureReadinessQuery.data.unpaidCustomerInvoices?.length ??
                      0}{' '}
                    · Unpaid Bills:{' '}
                    {closureReadinessQuery.data.unpaidVendorBills?.length ?? 0} ·
                    Overdue Retention:{' '}
                    {closureReadinessQuery.data.overdueRetention?.length ?? 0}.
                  </p>
                  <p>
                    {canClosureException
                      ? 'Resolve blockers before closing, or provide an audited exception reason below (Management / Admin override).'
                      : 'Only Management or System Admin (project.closure.exception) can override open reconciliation blockers.'}
                  </p>
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Commercial Settlement Notes
              </Label>
              <Textarea
                rows={2}
                className="text-sm"
                placeholder="Final invoicing status, retention payment terms, etc."
                value={commercialNotes}
                onChange={(e) => setCommercialNotes(e.target.value)}
              />
            </div>

            {closureReadinessQuery.data?.hasBlockers && (
              <>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Exception Category
                  </Label>
                  <Select
                    value={closureExceptionCategory || 'none'}
                    onValueChange={(v) =>
                      setClosureExceptionCategory(v === 'none' ? '' : v)
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Select category (optional)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none" className="text-xs">
                        General Override
                      </SelectItem>
                      <SelectItem
                        value="customer_settlement_pending"
                        className="text-xs"
                      >
                        Customer Settlement Pending
                      </SelectItem>
                      <SelectItem
                        value="pending_vendor_reconciliation"
                        className="text-xs"
                      >
                        Vendor Reconciliation Pending
                      </SelectItem>
                      <SelectItem
                        value="retention_holdback"
                        className="text-xs"
                      >
                        Retention Holdback
                      </SelectItem>
                      <SelectItem
                        value="management_approved_override"
                        className="text-xs"
                      >
                        Management Approved Override
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Audited Closure Exception Reason * (min 10 chars)
                  </Label>
                  <Textarea
                    rows={3}
                    className="text-sm"
                    placeholder="Document formal reason why commercial closure proceeds despite open POs, pending DCs, or site stock..."
                    value={closureExceptionReason}
                    onChange={(e) => setClosureExceptionReason(e.target.value)}
                  />
                </div>
              </>
            )}
          </div>

          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setIsCommercialOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              variant={
                closureReadinessQuery.data?.hasBlockers
                  ? 'destructive'
                  : 'default'
              }
              disabled={
                commercialMutation.isPending ||
                (Boolean(closureReadinessQuery.data?.hasBlockers) &&
                  (!canClosureException ||
                    closureExceptionReason.trim().length < 10))
              }
              onClick={() => {
                commercialMutation.mutate({
                  commercialClosureNotes: commercialNotes.trim() || null,
                  closureExceptionReason: closureReadinessQuery.data
                    ?.hasBlockers
                    ? closureExceptionReason.trim()
                    : null,
                  closureExceptionCategory: closureReadinessQuery.data
                    ?.hasBlockers
                    ? closureExceptionCategory || null
                    : null,
                });
              }}
            >
              {commercialMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {commercialMutation.isPending
                ? 'Finalizing...'
                : closureReadinessQuery.data?.hasBlockers
                  ? 'Close with Audited Exception'
                  : 'Confirm Closure'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <CreateAmcFromProjectDialog
        projectId={projectId}
        projectNumber="Project"
        open={isCreateAmcOpen}
        onOpenChange={setIsCreateAmcOpen}
      />

      {/* Waive Statutory Document Dialog */}
      <Dialog
        open={Boolean(waiveDocTarget)}
        onOpenChange={(open) => !open && setWaiveDocTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Waive Statutory Requirement
            </DialogTitle>
            <DialogDescription className="text-xs">
              Audited exception: provide formal authority justification (min 15
              chars).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label className="text-xs font-semibold">Waiver Reason *</Label>
            <Textarea
              rows={3}
              className="text-sm"
              placeholder="Document authority approval or statutory exemption reference..."
              value={waiveDocReason}
              onChange={(e) => setWaiveDocReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setWaiveDocTarget(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-9 text-xs"
              disabled={
                waiveDocReason.trim().length < 15 || waiveDocMutation.isPending
              }
              onClick={() =>
                waiveDocTarget &&
                waiveDocMutation.mutate({
                  docType: waiveDocTarget,
                  waiverReason: waiveDocReason.trim(),
                })
              }
            >
              Confirm Waiver
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Liquidated Damages Decision Dialog */}
      <Dialog
        open={Boolean(ldDecisionOpen)}
        onOpenChange={(open) => !open && setLdDecisionOpen(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              {ldDecisionOpen === 'confirmed'
                ? 'Confirm Liquidated Damages'
                : 'Waive Liquidated Damages'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Record management LD settlement decision on handover.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {ldDecisionOpen === 'confirmed' && (
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">LD Amount (₹) *</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={ldAmountInput}
                  onChange={(e) => setLdAmountInput(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Decision Notes *</Label>
              <Textarea
                rows={3}
                className="text-sm"
                placeholder="Commercial settlement or EOT basis notes..."
                value={ldNotesInput}
                onChange={(e) => setLdNotesInput(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setLdDecisionOpen(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant={ldDecisionOpen === 'confirmed' ? 'destructive' : 'default'}
              className="h-9 text-xs"
              disabled={!ldNotesInput.trim() || ldDecisionMutation.isPending}
              onClick={() =>
                ldDecisionOpen &&
                ldDecisionMutation.mutate({
                  ldDecision: ldDecisionOpen,
                  ldAmount:
                    ldDecisionOpen === 'confirmed' ? ldAmountInput : '0.00',
                  ldNotes: ldNotesInput.trim(),
                })
              }
            >
              Confirm Decision
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConcurrencyConflictDialog
        open={conflictOpen}
        onOpenChange={setConflictOpen}
        isReloading={handoverQuery.isFetching}
        onReload={async () => {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['projects', projectId] }),
            queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'handover'] }),
            queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'closure-readiness'] }),
          ]);
          setConflictOpen(false);
        }}
      />
    </div>
  );
}
