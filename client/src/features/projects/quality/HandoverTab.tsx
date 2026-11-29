import type { ReactNode } from 'react';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Building2,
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
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import { CreateAmcFromProjectDialog } from '@/features/amc/CreateAmcFromProjectDialog';
import {
  certifyOperationalCompletion,
  closureReadinessQueryOptions,
  executeCommercialClosure,
  projectHandoverQueryOptions,
  updateClearanceCertificate,
  updateCompletionDocument,
  updateNocCertificate,
  type HandoverDocStatus,
} from '@/api/quality';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { TRANSITION_FAST } from '@/lib/motion';
import { cn } from '@/lib/utils';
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
  accepted: { label: 'Accepted & Verified', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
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
}) {
  const badge = docStatusBadges[status];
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
              'shrink-0 px-2 py-0.5 text-[11px] font-medium',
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

        <Button
          variant="outline"
          size="sm"
          className="h-8 w-full text-xs"
          onClick={onAction}
        >
          <Upload className="mr-1.5 size-3.5" />
          {actionLabel}
        </Button>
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

  // Dialogs
  const [isClearanceOpen, setIsClearanceOpen] = useState(false);
  const [isNocOpen, setIsNocOpen] = useState(false);
  const [isCompDocOpen, setIsCompDocOpen] = useState(false);
  const [isCertifyOpen, setIsCertifyOpen] = useState(false);
  const [isCommercialOpen, setIsCommercialOpen] = useState(false);
  const [isCreateAmcOpen, setIsCreateAmcOpen] = useState(false);

  // Clearance form
  const [clrNum, setClrNum] = useState('');
  const [clrIssuer, setClrIssuer] = useState('');
  const [clrDate, setClrDate] = useState(new Date().toISOString().slice(0, 10));
  const [clrUrl, setClrUrl] = useState('');
  const [clrStatus, setClrStatus] = useState<HandoverDocStatus>('accepted');

  // NOC form
  const [nocNum, setNocNum] = useState('');
  const [nocIssuer, setNocIssuer] = useState('');
  const [nocDate, setNocDate] = useState(new Date().toISOString().slice(0, 10));
  const [nocExp, setNocExp] = useState('');
  const [nocUrl, setNocUrl] = useState('');
  const [nocStatus, setNocStatus] = useState<HandoverDocStatus>('accepted');

  // Completion doc form
  const [compNum, setCompNum] = useState('');
  const [compSignatory, setCompSignatory] = useState('');
  const [compDate, setCompDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [compUrl, setCompUrl] = useState('');
  const [compStatus, setCompStatus] = useState<HandoverDocStatus>('accepted');

  // Operational Completion form
  const [completionNotes, setCompletionNotes] = useState('');

  // Commercial closure form
  const [commercialNotes, setCommercialNotes] = useState('');
  const [closureExceptionReason, setClosureExceptionReason] = useState('');

  const handoverQuery = useQuery(projectHandoverQueryOptions(projectId));
  const closureReadinessQuery = useQuery(
    closureReadinessQueryOptions(projectId),
  );

  const clearanceMutation = useMutation({
    mutationFn: (payload: {
      clearanceCertificateNumber: string;
      clearanceCertificateIssuer: string;
      clearanceCertificateDate: string;
      clearanceCertificateFileUrl: string;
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
      nocFileUrl: string;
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
      completionDocumentFileUrl: string;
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
    mutationFn: (payload: { completionNotes?: string | null }) =>
      certifyOperationalCompletion(projectId, payload),
    onSuccess: () => {
      toast.success('Operational completion certified successfully!');
      setIsCertifyOpen(false);
      queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'handover'],
      });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Failed to certify operational completion'),
      );
    },
  });

  const commercialMutation = useMutation({
    mutationFn: (payload: {
      commercialClosureNotes?: string | null;
      closureExceptionReason?: string | null;
    }) => executeCommercialClosure(projectId, payload),
    onSuccess: () => {
      toast.success('Commercial closure finalized');
      setIsCommercialOpen(false);
      setClosureExceptionReason('');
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

  const handover = handoverQuery.data;

  const handleOpenClearance = () => {
    setClrNum(handover?.clearanceCertificateNumber ?? '');
    setClrIssuer(handover?.clearanceCertificateIssuer ?? '');
    setClrDate(
      handover?.clearanceCertificateDate ??
        new Date().toISOString().slice(0, 10),
    );
    setClrUrl(handover?.clearanceCertificateFileUrl ?? '');
    setClrStatus(handover?.clearanceCertificateStatus ?? 'accepted');
    setIsClearanceOpen(true);
  };

  const handleOpenNoc = () => {
    setNocNum(handover?.nocNumber ?? '');
    setNocIssuer(handover?.nocIssuer ?? '');
    setNocDate(handover?.nocDate ?? new Date().toISOString().slice(0, 10));
    setNocExp(handover?.nocExpiryDate ?? '');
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
    setCompUrl(handover?.completionDocumentFileUrl ?? '');
    setCompStatus(handover?.completionDocumentStatus ?? 'accepted');
    setIsCompDocOpen(true);
  };

  if (!handover) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-36 w-full rounded-xl" />
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-56 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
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

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={TRANSITION_FAST}
      className="space-y-6"
    >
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
      <div className="grid gap-2 rounded-xl border bg-card p-3 sm:grid-cols-3">
        <div
          className={cn(
            'flex items-center justify-between rounded-lg border px-3 py-2 text-xs',
            isOperationallyComplete
              ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
              : 'border-primary/30 bg-primary/5 text-foreground',
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            {isOperationallyComplete ? (
              <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <ShieldAlert className="size-4 text-primary" />
            )}
            <span>1. Statutory Gates</span>
          </span>
          <ChevronRight className="hidden size-3.5 text-muted-foreground sm:block" />
        </div>

        <div
          className={cn(
            'flex items-center justify-between rounded-lg border px-3 py-2 text-xs',
            isCommerciallyClosed || isReconciledClean
              ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
              : isOperationallyComplete
                ? 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300'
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
            'flex items-center justify-between rounded-lg border px-3 py-2 text-xs',
            isCommerciallyClosed
              ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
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
      <Card
        className={
          isOperationallyComplete
            ? 'border-emerald-500/30 bg-emerald-500/5'
            : 'border-primary/40'
        }
      >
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
        </CardContent>
      </Card>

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
          fileUrl={handover.clearanceCertificateFileUrl}
          fileLinkLabel="View Certificate File"
          actionLabel="Update Certificate"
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
          fileUrl={handover.nocFileUrl}
          fileLinkLabel="View NOC Document"
          actionLabel="Update NOC"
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
          fileUrl={handover.completionDocumentFileUrl}
          fileLinkLabel="View Signed Handover"
          actionLabel="Update Completion Doc"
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
            )}
          </div>
        </CardHeader>

        {!isCommerciallyClosed && closureReadinessQuery.data && (
          <CardContent className="space-y-3 border-t pt-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Pre-Closure Reconciliation Checklist
              </span>
              <Badge
                variant="outline"
                className={cn(
                  'px-2 py-0.5 text-[10px]',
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
                      'font-mono text-[11px] tabular-nums',
                      closureReadinessQuery.data.openPurchaseOrders.length > 0
                        ? SEMANTIC_BADGE_CLASSES.danger
                        : SEMANTIC_BADGE_CLASSES.neutral,
                    )}
                  >
                    {closureReadinessQuery.data.openPurchaseOrders.length}
                  </Badge>
                </div>
                {closureReadinessQuery.data.openPurchaseOrders.length > 0 && (
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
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
                      'font-mono text-[11px] tabular-nums',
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
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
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
                      'font-mono text-[11px] tabular-nums',
                      closureReadinessQuery.data.leftoverSiteStock.length > 0
                        ? SEMANTIC_BADGE_CLASSES.danger
                        : SEMANTIC_BADGE_CLASSES.neutral,
                    )}
                  >
                    {closureReadinessQuery.data.leftoverSiteStock.length}
                  </Badge>
                </div>
                {closureReadinessQuery.data.leftoverSiteStock.length > 0 && (
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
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
                      'font-mono text-[11px] tabular-nums',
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
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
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
                      'font-mono text-[11px] tabular-nums',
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
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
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

      {/* Clearance Dialog */}
      <Dialog open={isClearanceOpen} onOpenChange={setIsClearanceOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Update Fire Clearance Certificate
            </DialogTitle>
            <DialogDescription className="text-xs">
              Record statutory fire department clearance details.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-2">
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
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Certificate File URL
              </Label>
              <Input
                className="h-9 text-sm"
                placeholder="https://..."
                value={clrUrl}
                onChange={(e) => setClrUrl(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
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
                !clrUrl.trim() ||
                clearanceMutation.isPending
              }
              onClick={() => {
                clearanceMutation.mutate({
                  clearanceCertificateNumber: clrNum.trim(),
                  clearanceCertificateIssuer: clrIssuer.trim(),
                  clearanceCertificateDate: clrDate,
                  clearanceCertificateFileUrl: clrUrl.trim(),
                  clearanceCertificateStatus: clrStatus,
                });
              }}
            >
              {clearanceMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {clearanceMutation.isPending ? 'Saving...' : 'Save Certificate'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* NOC Dialog */}
      <Dialog open={isNocOpen} onOpenChange={setIsNocOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Update Fire Department NOC
            </DialogTitle>
            <DialogDescription className="text-xs">
              Record Fire Department No Objection Certificate details.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-2">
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
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                NOC Document File URL
              </Label>
              <Input
                className="h-9 text-sm"
                placeholder="https://..."
                value={nocUrl}
                onChange={(e) => setNocUrl(e.target.value)}
              />
            </div>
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

          <DialogFooter>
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
                !nocUrl.trim() ||
                nocMutation.isPending
              }
              onClick={() => {
                nocMutation.mutate({
                  nocNumber: nocNum.trim(),
                  nocIssuer: nocIssuer.trim(),
                  nocDate,
                  nocExpiryDate: nocExp || null,
                  nocFileUrl: nocUrl.trim(),
                  nocStatus,
                });
              }}
            >
              {nocMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {nocMutation.isPending ? 'Saving...' : 'Save NOC'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Completion Doc Dialog */}
      <Dialog open={isCompDocOpen} onOpenChange={setIsCompDocOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Update Practical Completion Document
            </DialogTitle>
            <DialogDescription className="text-xs">
              Record client-signed completion document details.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-2">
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
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Signed Document File URL
              </Label>
              <Input
                className="h-9 text-sm"
                placeholder="https://..."
                value={compUrl}
                onChange={(e) => setCompUrl(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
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
                !compUrl.trim() ||
                compDocMutation.isPending
              }
              onClick={() => {
                compDocMutation.mutate({
                  completionDocumentNumber: compNum.trim(),
                  completionSignatoryName: compSignatory.trim(),
                  completionDate: compDate,
                  completionDocumentFileUrl: compUrl.trim(),
                  completionDocumentStatus: compStatus,
                });
              }}
            >
              {compDocMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {compDocMutation.isPending ? 'Saving...' : 'Save Document'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Certify Operational Completion Dialog */}
      <Dialog open={isCertifyOpen} onOpenChange={setIsCertifyOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Certify Operational Completion
            </DialogTitle>
            <DialogDescription className="text-xs">
              This will transition the project status to completed and lock
              statutory requirements.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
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
              disabled={certifyMutation.isPending}
              onClick={() => {
                certifyMutation.mutate({
                  completionNotes: completionNotes.trim() || null,
                });
              }}
            >
              {certifyMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {certifyMutation.isPending
                ? 'Certifying...'
                : 'Certify & Complete Project'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Commercial Closure Dialog */}
      <Dialog open={isCommercialOpen} onOpenChange={setIsCommercialOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Execute Commercial Closure
            </DialogTitle>
            <DialogDescription className="text-xs">
              Finalize commercial settlement and mark project commercially
              closed.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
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
                    {closureReadinessQuery.data.unpaidVendorBills?.length ?? 0}.
                  </p>
                  <p>
                    Resolve blockers before closing, or provide an audited
                    exception reason below (Management / Admin override).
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
            )}
          </div>

          <DialogFooter>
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
                  closureExceptionReason.trim().length < 10)
              }
              onClick={() => {
                commercialMutation.mutate({
                  commercialClosureNotes: commercialNotes.trim() || null,
                  closureExceptionReason: closureReadinessQuery.data
                    ?.hasBlockers
                    ? closureExceptionReason.trim()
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
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CreateAmcFromProjectDialog
        projectId={projectId}
        projectNumber="Project"
        open={isCreateAmcOpen}
        onOpenChange={setIsCreateAmcOpen}
      />
    </motion.div>
  );
}
