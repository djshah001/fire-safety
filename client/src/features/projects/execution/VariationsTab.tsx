import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  FileCheck,
  GitPullRequest,
  IndianRupee,
  Loader2,
  PackagePlus,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  cancelExecutionEntity,
  createProjectVariation,
  projectVariationsQuery,
  recordProjectVariationCustomerApproval,
  reviewProjectVariationInternal,
  revokeProjectVariation,
  submitVariationToCustomer,
  triggerVariationMaterialPlan,
  withdrawProjectVariation,
  type ProjectVariation,
  type VariationStatus,
} from '@/api/execution';
import { masterLookupsQuery, type Item } from '@/api/masters';
import { projectPrivateFileDownloadUrl } from '@/api/projects';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { PrivateProjectFileInput } from '../components/PrivateProjectFileInput';
import {
  SEMANTIC_BADGE_CLASSES,
  type SemanticTone,
} from '../projectBadgeStyles';

const variationStatusBadges: Record<
  VariationStatus,
  { label: string; tone: SemanticTone }
> = {
  draft: { label: 'Draft', tone: 'neutral' },
  under_review: { label: 'Under Review', tone: 'attention' },
  approved_internal: { label: 'Internal Approved', tone: 'progress' },
  submitted_to_customer: { label: 'Sent to Client', tone: 'progress' },
  customer_approved: { label: 'Client Accepted', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' },
  revoked: { label: 'Revoked', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  superseded: { label: 'Superseded', tone: 'neutral' },
};

const reasonCategoryLabels: Record<string, string> = {
  customer_request: 'Customer Change Request',
  site_condition: 'Site Condition Deviation',
  regulatory_compliance: 'Fire Dept / CFO Compliance',
  design_optimization: 'Engineering Optimization',
  error_omission: 'Design Error / Omission',
  other: 'Other Scope Change',
};

type VariationFilterBucket =
  | 'all'
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected';

function getVariationFilterBucket(status: VariationStatus): VariationFilterBucket {
  if (status === 'draft') return 'draft';
  if (
    status === 'under_review' ||
    status === 'approved_internal' ||
    status === 'submitted_to_customer'
  ) {
    return 'submitted';
  }
  if (status === 'customer_approved') return 'approved';
  return 'rejected';
}

function formatInrSigned(value: string | number): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  const abs = Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-₹${abs}` : `₹${abs}`;
}

export function VariationsTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const { data: currentUser } = useQuery(currentUserQuery);
  const perms = currentUser?.permissions ?? [];
  const isAdmin = perms.includes('system.access.all');
  const canCreate = isAdmin || perms.includes('project.variation.create');
  const canReview = isAdmin || perms.includes('project.variation.review');
  const canApprove = isAdmin || perms.includes('project.variation.approve');

  const variationsQuery = useQuery(projectVariationsQuery(projectId));
  const variations = useMemo(
    () => variationsQuery.data ?? [],
    [variationsQuery.data],
  );

  // Strict backend-driven commercial visibility check
  const hasCommercialData = variations.some(
    (v) => v.costImpactAmount !== undefined && v.costImpactAmount !== null,
  );

  // Filter & Search
  const [search, setSearch] = useState('');
  const [statusBucket, setStatusBucket] =
    useState<VariationFilterBucket>('all');

  // Sheets & Dialogs
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [detailVariationId, setDetailVariationId] = useState<string | null>(
    null,
  );
  const [actionTarget, setActionTarget] = useState<ProjectVariation | null>(
    null,
  );
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [revokeDialogOpen, setRevokeDialogOpen] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');
  const [withdrawTarget, setWithdrawTarget] = useState<ProjectVariation | null>(
    null,
  );
  const [withdrawReason, setWithdrawReason] = useState('');
  const [cancelTarget, setCancelTarget] = useState<ProjectVariation | null>(
    null,
  );
  const [cancelReason, setCancelReason] = useState('');
  const [customerEvidenceFileId, setCustomerEvidenceFileId] = useState<
    string | null
  >(null);
  const [variationAttemptKey, setVariationAttemptKey] = useState(() =>
    crypto.randomUUID(),
  );

  // Form states - Create
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reasonCategory, setReasonCategory] = useState('customer_request');
  const [scopeDeltaSummary, setScopeDeltaSummary] = useState('');
  const [scheduleImpactDays, setScheduleImpactDays] = useState('0');
  const [costImpactAmount, setCostImpactAmount] = useState('0');
  const [extraMaterials, setExtraMaterials] = useState<
    Array<{
      itemId: string;
      itemLabel: string;
      unitId: string;
      unitSymbol: string;
      deltaQty: string;
      unitRate?: string;
      notes: string;
    }>
  >([]);
  const [extraItemId, setExtraItemId] = useState('none');
  const [extraQty, setExtraQty] = useState('1');
  const [extraUnitRate, setExtraUnitRate] = useState('');
  const [extraNotes, setExtraNotes] = useState('');

  const detailVariation = useMemo(
    () => variations.find((v) => v.id === detailVariationId) ?? null,
    [variations, detailVariationId],
  );

  const itemsQuery = useQuery({
    ...masterLookupsQuery('items'),
    enabled: createSheetOpen || Boolean(detailVariation),
  });
  const availableItems = useMemo(
    () => (itemsQuery.data?.items ?? []) as Item[],
    [itemsQuery.data?.items],
  );
  const itemLookupMap = useMemo(
    () => new Map(availableItems.map((it) => [it.id, it])),
    [availableItems],
  );

  // Form states - Technical Review & Customer Approval
  const [reviewAction, setReviewAction] = useState<
    'approve_internal' | 'reject'
  >('approve_internal');
  const [designReviewNotes, setDesignReviewNotes] = useState('');
  const [customerEvidenceSnapshot, setCustomerEvidenceSnapshot] = useState('');

  function invalidateVariationCaches() {
    queryClient.invalidateQueries({
      queryKey: ['projects', projectId, 'variations'],
    });
    queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
    queryClient.invalidateQueries({
      queryKey: ['projects', 'boq-status', projectId],
    });
    queryClient.invalidateQueries({ queryKey: ['inventory'] });
    queryClient.invalidateQueries({ queryKey: ['procurement', 'requisitions'] });
  }

  const createVariationMutation = useMutation({
    mutationFn: (input: Parameters<typeof createProjectVariation>[1]) =>
      createProjectVariation(projectId, input),
    onSuccess: () => {
      toast.success('Site variation initiated successfully');
      setCreateSheetOpen(false);
      setTitle('');
      setDescription('');
      setScopeDeltaSummary('');
      setScheduleImpactDays('0');
      setCostImpactAmount('0');
      setExtraMaterials([]);
      setExtraItemId('none');
      setExtraQty('1');
      setExtraUnitRate('');
      setExtraNotes('');
      setVariationAttemptKey(crypto.randomUUID());
      invalidateVariationCaches();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to create variation'));
    },
  });

  const reviewVariationMutation = useMutation({
    mutationFn: (input: {
      action: 'approve_internal' | 'reject';
      designReviewNotes: string;
    }) =>
      reviewProjectVariationInternal(
        projectId,
        actionTarget!.id,
        input,
      ),
    onSuccess: () => {
      toast.success('Technical design review completed');
      setReviewDialogOpen(false);
      setDesignReviewNotes('');
      invalidateVariationCaches();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to complete review'));
    },
  });

  const customerApprovalMutation = useMutation({
    mutationFn: (input: {
      customerEvidenceSnapshot: string;
      customerEvidenceFileId?: string | null;
    }) =>
      recordProjectVariationCustomerApproval(
        projectId,
        actionTarget!.id,
        input,
      ),
    onSuccess: () => {
      toast.success('Customer variation approval recorded & baseline updated');
      setCustomerDialogOpen(false);
      setCustomerEvidenceSnapshot('');
      setCustomerEvidenceFileId(null);
      invalidateVariationCaches();
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'milestones'],
      });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Failed to record customer approval'),
      );
    },
  });

  const triggerMaterialMutation = useMutation({
    mutationFn: (variationId: string) =>
      triggerVariationMaterialPlan(projectId, variationId, { mode: 'auto' }),
    onSuccess: (res) => {
      const createdParts: string[] = [];
      if (res.mir) createdParts.push(`Store MIR ${res.mir.mirNumber}`);
      if (res.requisition) {
        createdParts.push(
          `Requisition ${res.requisition.requisitionNumber}`,
        );
      }
      toast.success(
        createdParts.length > 0
          ? `Material plan triggered: ${createdParts.join(' + ')}`
          : 'Extra material plan recorded',
      );
      invalidateVariationCaches();
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Failed to send extra material plan'),
      );
    },
  });

  const revokeVariationMutation = useMutation({
    mutationFn: (reason: string) =>
      revokeProjectVariation(projectId, actionTarget!.id, { reason }),
    onSuccess: () => {
      toast.success('Variation revoked and commercial baseline recalculated');
      setRevokeDialogOpen(false);
      setRevokeReason('');
      invalidateVariationCaches();
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'milestones'],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to revoke variation'));
    },
  });

  const submitCustomerMutation = useMutation({
    mutationFn: (variationId: string) =>
      submitVariationToCustomer(projectId, variationId),
    onSuccess: () => {
      toast.success('Variation marked as submitted to customer');
      invalidateVariationCaches();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to submit to customer'));
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: (input: { variationId: string; reason: string }) =>
      withdrawProjectVariation(projectId, input.variationId, {
        reason: input.reason,
      }),
    onSuccess: () => {
      toast.success('Variation withdrawn');
      setWithdrawTarget(null);
      setWithdrawReason('');
      invalidateVariationCaches();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to withdraw variation'));
    },
  });

  const cancelVariationMutation = useMutation({
    mutationFn: (input: { variationId: string; cancellationReason: string }) =>
      cancelExecutionEntity(projectId, 'variations', input.variationId, {
        cancellationReason: input.cancellationReason,
      }),
    onSuccess: () => {
      toast.success('Variation cancelled');
      setCancelTarget(null);
      setCancelReason('');
      invalidateVariationCaches();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to cancel variation'));
    },
  });

  const stats = useMemo(() => {
    const counts = {
      all: variations.length,
      draft: 0,
      submitted: 0,
      approved: 0,
      rejected: 0,
    };
    let netApprovedCost = 0;
    let pendingCost = 0;
    for (const v of variations) {
      const bucket = getVariationFilterBucket(v.status);
      counts[bucket] += 1;
      const amt = Number(v.costImpactAmount ?? 0);
      if (Number.isFinite(amt)) {
        if (v.status === 'customer_approved') netApprovedCost += amt;
        else if (bucket === 'submitted' || bucket === 'draft') {
          pendingCost += amt;
        }
      }
    }
    return {
      counts,
      netApprovedCost,
      pendingCost,
    };
  }, [variations]);

  const filteredVariations = useMemo(() => {
    const term = search.trim().toLowerCase();
    return variations.filter((v) => {
      if (
        statusBucket !== 'all' &&
        getVariationFilterBucket(v.status) !== statusBucket
      ) {
        return false;
      }
      if (!term) return true;
      return (
        v.variationNumber.toLowerCase().includes(term) ||
        v.title.toLowerCase().includes(term) ||
        v.scopeDeltaSummary.toLowerCase().includes(term)
      );
    });
  }, [variations, search, statusBucket]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            Scope Variations &amp; Deviations
          </h2>
          <p className="text-xs text-muted-foreground">
            Track site deviations, extra material scope, technical review, and
            client change-order approvals.
          </p>
        </div>
        {canCreate && (
          <Button
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setCreateSheetOpen(true)}
          >
            <Plus className="size-3.5" />
            Initiate Variation
          </Button>
        )}
      </div>

      {/* Top KPI Summary Strip */}
      <div
        className={cn(
          'grid gap-3 sm:grid-cols-2',
          hasCommercialData ? 'lg:grid-cols-4' : 'lg:grid-cols-3',
        )}
      >
        <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total Variations</span>
            <GitPullRequest className="size-3.5 text-primary" />
          </div>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
            {stats.counts.all}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Pending Review / Client</span>
            <CalendarClock className="size-3.5 text-amber-500" />
          </div>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
            {stats.counts.draft + stats.counts.submitted}
          </p>
        </div>

        <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Approved</span>
            <CheckCircle2 className="size-3.5 text-emerald-500" />
          </div>
          <p className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums dark:text-emerald-400">
            {stats.counts.approved}
          </p>
        </div>

        {hasCommercialData && (
          <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Net Value Impact</span>
              <IndianRupee className="size-3.5 text-primary" />
            </div>
            <p className="mt-1 font-mono text-2xl font-semibold tabular-nums">
              {formatInrSigned(stats.netApprovedCost)}
            </p>
            {stats.pendingCost !== 0 && (
              <p className="text-[11px] text-muted-foreground tabular-nums">
                Pending: {formatInrSigned(stats.pendingCost)}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Filter & Search Bar */}
      {variations.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'All', stats.counts.all],
                ['draft', 'Draft', stats.counts.draft],
                ['submitted', 'Submitted', stats.counts.submitted],
                ['approved', 'Approved', stats.counts.approved],
                ['rejected', 'Rejected', stats.counts.rejected],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusBucket(key)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                  statusBucket === key
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                  count === 0 && statusBucket !== key && 'opacity-60',
                )}
              >
                {label}
                <span className="font-mono text-[11px] tabular-nums">
                  {count}
                </span>
              </button>
            ))}
          </div>

          <div className="relative w-64 max-w-full">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search variation # or title..."
              className="h-8 pr-7 pl-8 text-xs"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearch('')}
                className="absolute top-2 right-2 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scannable Table */}
      {variationsQuery.isPending ? (
        <div className="space-y-2 rounded-lg border border-border bg-card p-4">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : variations.length === 0 ? (
        <div className="rounded-lg border border-border bg-card px-6 py-10 text-center">
          <GitPullRequest className="mx-auto mb-2 size-6 text-muted-foreground/40" />
          <p className="text-sm font-semibold text-foreground">
            No site variations or scope changes initiated
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Record site deviations or client additions here to request extra
            materials and track baseline approvals cleanly.
          </p>
          {canCreate && (
            <Button
              size="sm"
              className="mt-4 h-8 text-xs"
              onClick={() => setCreateSheetOpen(true)}
            >
              <Plus className="mr-1.5 size-3.5" />
              Initiate Variation
            </Button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card shadow-xs">
          <Table>
            <TableHeader className="sticky top-0 z-10 border-b border-border bg-muted/60">
              <TableRow className="hover:bg-transparent">
                <TableHead className="px-3 py-2.5 text-xs">
                  Variation #
                </TableHead>
                <TableHead className="min-w-[230px] px-3 py-2.5 text-xs">
                  Title &amp; Scope Summary
                </TableHead>
                <TableHead className="px-3 py-2.5 text-xs">Category</TableHead>
                <TableHead className="px-3 py-2.5 text-xs">
                  Items &amp; Schedule
                </TableHead>
                {hasCommercialData && (
                  <TableHead className="px-3 py-2.5 text-right text-xs">
                    Commercial Impact
                  </TableHead>
                )}
                <TableHead className="px-3 py-2.5 text-xs">Status</TableHead>
                <TableHead className="px-3 py-2.5 text-xs">
                  Created By &amp; Date
                </TableHead>
                <TableHead className="px-3 py-2.5 text-right text-xs">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredVariations.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={hasCommercialData ? 8 : 7}
                    className="px-3 py-8 text-center text-xs text-muted-foreground"
                  >
                    No variations match your current search or filter.
                  </TableCell>
                </TableRow>
              ) : (
                filteredVariations.map((v) => {
                  const badge = variationStatusBadges[v.status] || {
                    label: v.status,
                    tone: 'neutral' as SemanticTone,
                  };
                  const itemCount = v.extraMaterialItems?.length ?? 0;
                  const netItemDelta = (v.extraMaterialItems ?? []).reduce(
                    (acc, item) => acc + (Number(item.deltaQty) || 0),
                    0,
                  );

                  return (
                    <TableRow
                      key={v.id}
                      onClick={() => setDetailVariationId(v.id)}
                      className="cursor-pointer transition-colors duration-150 hover:bg-muted/45"
                    >
                      <TableCell className="px-3 py-2.5 align-top font-mono text-xs font-semibold text-primary tabular-nums">
                        {v.variationNumber}
                      </TableCell>
                      <TableCell className="max-w-xs px-3 py-2.5 align-top">
                        <p className="text-xs font-medium text-foreground">
                          {v.title}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                          {v.scopeDeltaSummary}
                        </p>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 align-top text-xs text-muted-foreground">
                        {reasonCategoryLabels[v.reasonCategory] ||
                          v.reasonCategory}
                      </TableCell>
                      <TableCell className="px-3 py-2.5 align-top text-xs">
                        <div className="font-mono text-xs tabular-nums">
                          {itemCount > 0
                            ? `${itemCount} ${itemCount === 1 ? 'item' : 'items'} (${netItemDelta >= 0 ? '+' : ''}${netItemDelta.toLocaleString('en-IN', { maximumFractionDigits: 4 })})`
                            : 'No material lines'}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                          {v.scheduleImpactDays > 0
                            ? `+${v.scheduleImpactDays} schedule days`
                            : '0 schedule days'}
                        </div>
                      </TableCell>
                      {hasCommercialData && (
                        <TableCell className="px-3 py-2.5 text-right align-top font-mono text-xs font-semibold tabular-nums">
                          {v.costImpactAmount !== undefined &&
                          v.costImpactAmount !== null
                            ? formatInrSigned(v.costImpactAmount)
                            : '—'}
                        </TableCell>
                      )}
                      <TableCell className="px-3 py-2.5 align-top">
                        <Badge
                          variant="outline"
                          className={cn(
                            'rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap',
                            SEMANTIC_BADGE_CLASSES[badge.tone],
                          )}
                        >
                          {badge.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 align-top text-xs text-muted-foreground">
                        <div>{v.initiatorName}</div>
                        <div className="font-mono text-[11px] tabular-nums">
                          {new Date(v.createdAt).toLocaleDateString('en-IN')}
                        </div>
                      </TableCell>
                      <TableCell
                        className="px-3 py-2.5 text-right align-top"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {(v.status === 'draft' ||
                            v.status === 'under_review') &&
                            canReview && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => {
                                  setActionTarget(v);
                                  setDesignReviewNotes('');
                                  setReviewAction('approve_internal');
                                  setReviewDialogOpen(true);
                                }}
                              >
                                <ShieldCheck className="mr-1 size-3.5" />
                                Review
                              </Button>
                            )}
                          {v.status === 'approved_internal' && canApprove && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              disabled={submitCustomerMutation.isPending}
                              onClick={() => submitCustomerMutation.mutate(v.id)}
                            >
                              Send to Client
                            </Button>
                          )}
                          {(v.status === 'approved_internal' ||
                            v.status === 'submitted_to_customer') &&
                            canApprove && (
                              <Button
                                size="sm"
                                variant="default"
                                className="h-7 text-xs"
                                onClick={() => {
                                  setActionTarget(v);
                                  setCustomerEvidenceSnapshot('');
                                  setCustomerEvidenceFileId(null);
                                  setCustomerDialogOpen(true);
                                }}
                              >
                                <FileCheck className="mr-1 size-3.5" />
                                Client Order
                              </Button>
                            )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs"
                            onClick={() => setDetailVariationId(v.id)}
                          >
                            Details
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Spacious Detail & Timeline Sheet (size="xl") */}
      <Sheet
        open={Boolean(detailVariation)}
        onOpenChange={(open) => {
          if (!open) setDetailVariationId(null);
        }}
      >
        <SheetContent size="xl">
          {detailVariation && (
            <>
              <SheetHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-primary">
                    {detailVariation.variationNumber}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'px-2 py-0.5 text-xs font-medium',
                      SEMANTIC_BADGE_CLASSES[
                        variationStatusBadges[detailVariation.status]?.tone ??
                          'neutral'
                      ],
                    )}
                  >
                    {variationStatusBadges[detailVariation.status]?.label ??
                      detailVariation.status}
                  </Badge>
                  <Badge variant="secondary" className="text-[11px]">
                    {reasonCategoryLabels[detailVariation.reasonCategory] ||
                      detailVariation.reasonCategory}
                  </Badge>
                </div>
                <SheetTitle className="mt-1 text-base font-semibold">
                  {detailVariation.title}
                </SheetTitle>
                <SheetDescription className="text-xs">
                  Initiated by {detailVariation.initiatorName} on{' '}
                  {new Date(detailVariation.createdAt).toLocaleDateString('en-IN')}
                </SheetDescription>
              </SheetHeader>

              <SheetBody className="space-y-6">
                {/* Key Metric Cards */}
                <div
                  className={cn(
                    'grid gap-3 sm:grid-cols-2',
                    detailVariation.costImpactAmount !== undefined &&
                      detailVariation.costImpactAmount !== null
                      ? 'sm:grid-cols-3'
                      : 'sm:grid-cols-2',
                  )}
                >
                  <div className="rounded-md border border-border bg-card px-3.5 py-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      Schedule Impact
                    </div>
                    <div className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                      {detailVariation.scheduleImpactDays > 0
                        ? `+${detailVariation.scheduleImpactDays} days`
                        : '0 days'}
                    </div>
                  </div>
                  <div className="rounded-md border border-border bg-card px-3.5 py-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      Extra Material Lines
                    </div>
                    <div className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                      {detailVariation.extraMaterialItems?.length ?? 0}
                    </div>
                  </div>
                  {detailVariation.costImpactAmount !== undefined &&
                    detailVariation.costImpactAmount !== null && (
                      <div className="rounded-md border border-border bg-card px-3.5 py-2.5">
                        <div className="text-[11px] text-muted-foreground">
                          Commercial Impact
                        </div>
                        <div className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                          {formatInrSigned(detailVariation.costImpactAmount)}
                        </div>
                      </div>
                    )}
                </div>

                {/* Approval & Baseline Timeline */}
                <section className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Approval &amp; Execution Timeline
                  </h3>
                  <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium text-foreground">
                          1. Scope Deviation Initiated
                        </p>
                        <p className="text-muted-foreground">
                          By {detailVariation.initiatorName}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {new Date(detailVariation.createdAt).toLocaleDateString(
                          'en-IN',
                        )}
                      </span>
                    </div>

                    <div className="flex items-start justify-between gap-2 border-t border-border/60 pt-2">
                      <div>
                        <p className="font-medium text-foreground">
                          2. Internal Technical Review
                        </p>
                        <p className="text-muted-foreground">
                          {detailVariation.designReviewNotes ||
                            (detailVariation.status === 'draft' ||
                            detailVariation.status === 'under_review'
                              ? 'Awaiting engineering review'
                              : 'Reviewed')}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {detailVariation.designReviewedAt
                          ? new Date(
                              detailVariation.designReviewedAt,
                            ).toLocaleDateString('en-IN')
                          : 'Pending'}
                      </span>
                    </div>

                    <div className="flex items-start justify-between gap-2 border-t border-border/60 pt-2">
                      <div className="space-y-1">
                        <p className="font-medium text-foreground">
                          3. Client Approval &amp; Baseline Sync
                        </p>
                        <p className="text-muted-foreground">
                          {detailVariation.customerEvidenceSnapshot ||
                            (detailVariation.status === 'customer_approved'
                              ? 'Accepted by client'
                              : 'Awaiting client sign-off')}
                        </p>
                        {detailVariation.customerEvidenceFileId && (
                          <a
                            href={projectPrivateFileDownloadUrl(
                              projectId,
                              detailVariation.customerEvidenceFileId,
                            )}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
                          >
                            View client change-order file
                            <ExternalLink className="size-3" />
                          </a>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                        {detailVariation.customerApprovedAt
                          ? new Date(
                              detailVariation.customerApprovedAt,
                            ).toLocaleDateString('en-IN')
                          : 'Pending'}
                      </span>
                    </div>

                    {(detailVariation.extraMaterialItems?.length ?? 0) > 0 && (
                      <div className="flex items-start justify-between gap-2 border-t border-border/60 pt-2">
                        <div>
                          <p className="font-medium text-foreground">
                            4. Store / Purchase Material Plan
                          </p>
                          <p className="text-muted-foreground">
                            {detailVariation.materialPlanTriggeredAt
                              ? `Dispatched (${detailVariation.materialPlanStatusJsonb?.length ?? 0} line outcomes)`
                              : 'Available once client accepts the variation'}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {detailVariation.materialPlanTriggeredAt
                            ? new Date(
                                detailVariation.materialPlanTriggeredAt,
                              ).toLocaleDateString('en-IN')
                            : 'Not sent'}
                        </span>
                      </div>
                    )}
                  </div>
                </section>

                {/* Scope & Justification */}
                <section className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 rounded-lg border border-border bg-card p-3.5">
                    <h4 className="text-xs font-semibold text-foreground">
                      Scope Delta Summary
                    </h4>
                    <p className="text-xs whitespace-pre-wrap text-muted-foreground">
                      {detailVariation.scopeDeltaSummary}
                    </p>
                  </div>
                  <div className="space-y-1.5 rounded-lg border border-border bg-card p-3.5">
                    <h4 className="text-xs font-semibold text-foreground">
                      Technical Justification
                    </h4>
                    <p className="text-xs whitespace-pre-wrap text-muted-foreground">
                      {detailVariation.description || '—'}
                    </p>
                  </div>
                </section>

                {/* Extra Material Items */}
                <section className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <PackagePlus className="size-3.5" />
                    Extra Material Items
                  </h3>
                  {(detailVariation.variationLines?.length ??
                    detailVariation.extraMaterialItems?.length ??
                    0) === 0 ? (
                    <div className="rounded-md border border-dashed border-border px-4 py-5 text-center text-xs text-muted-foreground">
                      No extra material items attached to this variation.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-md border border-border">
                      <Table>
                        <TableHeader className="bg-muted/40">
                          <TableRow>
                            <TableHead className="px-3 py-2 text-xs">
                              Item
                            </TableHead>
                            <TableHead className="px-3 py-2 text-right text-xs">
                              Delta Qty
                            </TableHead>
                            {isAdmin && (
                              <>
                                <TableHead className="px-3 py-2 text-right text-xs">
                                  Unit Rate
                                </TableHead>
                                <TableHead className="px-3 py-2 text-right text-xs">
                                  Line Total
                                </TableHead>
                              </>
                            )}
                            <TableHead className="px-3 py-2 text-xs">
                              Notes
                            </TableHead>
                            {detailVariation.materialPlanTriggeredAt && (
                              <TableHead className="px-3 py-2 text-xs">
                                Plan Outcome
                              </TableHead>
                            )}
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(detailVariation.variationLines &&
                          detailVariation.variationLines.length > 0
                            ? detailVariation.variationLines.map((vl, idx) => ({
                                key: vl.id,
                                idx,
                                itemId: vl.itemId,
                                itemCode: vl.itemCode,
                                itemName: vl.itemName,
                                brandName: vl.brandName,
                                unitSymbol: vl.unitSymbol,
                                deltaQty: vl.quantity,
                                unitRate: vl.unitRate ?? null,
                                lineTotal: vl.lineTotal ?? null,
                                notes: vl.notes,
                              }))
                            : detailVariation.extraMaterialItems.map((em, idx) => {
                                const lookedUp = itemLookupMap.get(em.itemId);
                                return {
                                  key: `${em.itemId}-${idx}`,
                                  idx,
                                  itemId: em.itemId,
                                  itemCode: lookedUp?.code ?? null,
                                  itemName: lookedUp?.name ?? null,
                                  brandName: null as string | null,
                                  unitSymbol: lookedUp?.unitSymbol ?? '',
                                  deltaQty: em.deltaQty,
                                  unitRate: null as string | null,
                                  lineTotal: null as string | null,
                                  notes: em.notes ?? null,
                                };
                              })
                          ).map((row) => {
                            const planOutcome = (
                              detailVariation.materialPlanStatusJsonb ?? []
                            ).find((s) => s.lineIndex === row.idx);
                            return (
                              <TableRow key={row.key}>
                                <TableCell className="px-3 py-2 text-xs">
                                  {row.itemCode ? (
                                    <div>
                                      <span className="font-mono font-semibold">
                                        {row.itemCode}
                                      </span>{' '}
                                      · {row.itemName}
                                      {row.brandName && (
                                        <span className="ml-1.5 text-muted-foreground">
                                          ({row.brandName})
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="font-mono text-muted-foreground">
                                      {row.itemId}
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell className="px-3 py-2 text-right font-mono text-xs font-semibold tabular-nums">
                                  {Number(row.deltaQty) > 0 ? '+' : ''}
                                  {row.deltaQty}
                                  {row.unitSymbol ? ` ${row.unitSymbol}` : ''}
                                </TableCell>
                                {isAdmin && (
                                  <>
                                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                                      {row.unitRate !== null
                                        ? formatInrSigned(row.unitRate)
                                        : '—'}
                                    </TableCell>
                                    <TableCell className="px-3 py-2 text-right font-mono text-xs tabular-nums">
                                      {row.lineTotal !== null
                                        ? formatInrSigned(row.lineTotal)
                                        : '—'}
                                    </TableCell>
                                  </>
                                )}
                                <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                                  {row.notes || '—'}
                                </TableCell>
                                {detailVariation.materialPlanTriggeredAt && (
                                  <TableCell className="px-3 py-2 text-xs">
                                    {planOutcome ? (
                                      <Badge
                                        variant="outline"
                                        className={cn(
                                          'text-[10px] capitalize',
                                          planOutcome.status === 'failed'
                                            ? SEMANTIC_BADGE_CLASSES.danger
                                            : SEMANTIC_BADGE_CLASSES.progress,
                                        )}
                                      >
                                        {planOutcome.status.replace(/_/g, ' ')}
                                      </Badge>
                                    ) : (
                                      '—'
                                    )}
                                  </TableCell>
                                )}
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </section>
              </SheetBody>

              <SheetFooter className="flex-wrap gap-2 sm:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(detailVariation.status === 'draft' ||
                    detailVariation.status === 'under_review') &&
                    canReview && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={() => {
                          setActionTarget(detailVariation);
                          setDesignReviewNotes('');
                          setReviewAction('approve_internal');
                          setReviewDialogOpen(true);
                        }}
                      >
                        <ShieldCheck className="mr-1 size-3.5" />
                        Review
                      </Button>
                    )}
                  {detailVariation.status === 'approved_internal' &&
                    canApprove && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        disabled={submitCustomerMutation.isPending}
                        onClick={() =>
                          submitCustomerMutation.mutate(detailVariation.id)
                        }
                      >
                        Send to Client
                      </Button>
                    )}
                  {(detailVariation.status === 'approved_internal' ||
                    detailVariation.status === 'submitted_to_customer') &&
                    canApprove && (
                      <Button
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => {
                          setActionTarget(detailVariation);
                          setCustomerEvidenceSnapshot('');
                          setCustomerEvidenceFileId(null);
                          setCustomerDialogOpen(true);
                        }}
                      >
                        <FileCheck className="mr-1 size-3.5" />
                        Record Client Order
                      </Button>
                    )}
                  {detailVariation.status === 'customer_approved' &&
                    (detailVariation.extraMaterialItems?.length ?? 0) > 0 &&
                    (!detailVariation.materialPlanTriggeredAt ||
                      (detailVariation.materialPlanStatusJsonb ?? []).some(
                        (s) => s.status === 'failed',
                      )) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        disabled={triggerMaterialMutation.isPending}
                        onClick={() =>
                          triggerMaterialMutation.mutate(detailVariation.id)
                        }
                      >
                        {triggerMaterialMutation.isPending && (
                          <Loader2 className="mr-1 size-3.5 animate-spin" />
                        )}
                        {(detailVariation.materialPlanStatusJsonb ?? []).some(
                          (s) => s.status === 'failed',
                        )
                          ? 'Retry Failed Material Lines'
                          : 'Send Extra Material to Purchase/Store'}
                      </Button>
                    )}
                  {(detailVariation.status === 'draft' ||
                    detailVariation.status === 'under_review' ||
                    detailVariation.status === 'approved_internal' ||
                    detailVariation.status === 'submitted_to_customer') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs"
                      onClick={() => {
                        setWithdrawTarget(detailVariation);
                        setWithdrawReason('');
                      }}
                    >
                      Withdraw
                    </Button>
                  )}
                  {(detailVariation.status === 'draft' ||
                    detailVariation.status === 'under_review' ||
                    detailVariation.status === 'rejected' ||
                    detailVariation.status === 'withdrawn') && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs text-destructive hover:text-destructive"
                      onClick={() => {
                        setCancelTarget(detailVariation);
                        setCancelReason('');
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                  {detailVariation.status === 'customer_approved' &&
                    canApprove && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs text-destructive hover:text-destructive"
                        onClick={() => {
                          setActionTarget(detailVariation);
                          setRevokeReason('');
                          setRevokeDialogOpen(true);
                        }}
                      >
                        <Ban className="mr-1 size-3.5" />
                        Revoke
                      </Button>
                    )}
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() => setDetailVariationId(null)}
                >
                  Close
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Sheet: Initiate Variation (size="xl", commercial fields strictly Admin-only) */}
      <Sheet open={createSheetOpen} onOpenChange={setCreateSheetOpen}>
        <SheetContent size="xl">
          <SheetHeader>
            <SheetTitle className="text-base font-semibold">
              Initiate Project Variation
            </SheetTitle>
            <SheetDescription className="text-xs">
              Draft a scope deviation or client addition with schedule and extra
              material requirements.
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="var-title" className="text-xs font-semibold">
                Variation Title *
              </Label>
              <Input
                id="var-title"
                className="h-9 text-sm"
                placeholder="e.g. Basement 2 Car Park Additional Smoke Detectors"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div
              className={cn(
                'grid gap-3',
                isAdmin ? 'sm:grid-cols-3' : 'sm:grid-cols-2',
              )}
            >
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Reason Category *</Label>
                <Select value={reasonCategory} onValueChange={setReasonCategory}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="customer_request" className="text-xs">
                      Customer Request / Scope Addition
                    </SelectItem>
                    <SelectItem value="site_condition" className="text-xs">
                      Site Condition / Routing Obstacle
                    </SelectItem>
                    <SelectItem value="regulatory_compliance" className="text-xs">
                      Fire Department / CFO Compliance
                    </SelectItem>
                    <SelectItem value="design_optimization" className="text-xs">
                      Engineering Optimization
                    </SelectItem>
                    <SelectItem value="error_omission" className="text-xs">
                      Design Error / Drawing Revision
                    </SelectItem>
                    <SelectItem value="other" className="text-xs">
                      Other Scope Change
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="var-days" className="text-xs font-semibold">
                  Schedule Impact (Days)
                </Label>
                <Input
                  id="var-days"
                  type="number"
                  min="0"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={scheduleImpactDays}
                  onChange={(e) => setScheduleImpactDays(e.target.value)}
                />
              </div>

              {isAdmin && (
                <div className="space-y-1.5">
                  <Label htmlFor="var-cost" className="text-xs font-semibold">
                    Estimated Cost Impact (₹)
                  </Label>
                  <Input
                    id="var-cost"
                    type="number"
                    step="100"
                    className="h-9 font-mono text-xs tabular-nums"
                    value={costImpactAmount}
                    onChange={(e) => setCostImpactAmount(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="var-delta" className="text-xs font-semibold">
                Scope Delta Summary *
              </Label>
              <Textarea
                id="var-delta"
                rows={3}
                className="text-sm"
                placeholder="List items, piping meters, cabling additions, or demolition needed..."
                value={scopeDeltaSummary}
                onChange={(e) => setScopeDeltaSummary(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="var-desc" className="text-xs font-semibold">
                Technical Justification
              </Label>
              <Textarea
                id="var-desc"
                rows={2}
                className="text-sm"
                placeholder="Why is this change necessary and what are the engineering implications..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3.5">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Extra Material Items (Optional)
              </Label>
              <div className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-12 sm:col-span-5">
                  <SearchableSelect
                    value={extraItemId === 'none' ? '' : extraItemId}
                    onValueChange={(val) => setExtraItemId(val || 'none')}
                    placeholder="Search catalogue item..."
                    searchPlaceholder="Search by code or name..."
                    emptyText={
                      itemsQuery.isPending
                        ? 'Loading items...'
                        : 'No catalogue items found.'
                    }
                    options={availableItems.map((it) => ({
                      value: it.id,
                      label: `${it.code} - ${it.name}`,
                      meta: it.unitSymbol,
                      keywords: [it.specification ?? ''],
                    }))}
                    triggerClassName="h-8 text-xs"
                  />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="+/- Qty"
                    className="h-8 font-mono text-xs tabular-nums"
                    value={extraQty}
                    onChange={(e) => setExtraQty(e.target.value)}
                  />
                </div>
                <div className={cn('col-span-5', isAdmin ? 'sm:col-span-2' : 'sm:col-span-3')}>
                  <Input
                    placeholder="Reason / note..."
                    className="h-8 text-xs"
                    value={extraNotes}
                    onChange={(e) => setExtraNotes(e.target.value)}
                  />
                </div>
                {isAdmin && (
                  <div className="col-span-4 sm:col-span-1">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Rate ₹"
                      className="h-8 font-mono text-xs tabular-nums"
                      value={extraUnitRate}
                      onChange={(e) => setExtraUnitRate(e.target.value)}
                    />
                  </div>
                )}
                <div className="col-span-3 sm:col-span-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-8 w-full text-xs"
                    disabled={
                      extraItemId === 'none' ||
                      !Number.isFinite(Number(extraQty)) ||
                      Number(extraQty) === 0
                    }
                    onClick={() => {
                      const chosen = availableItems.find(
                        (i) => i.id === extraItemId,
                      );
                      if (!chosen) return;
                      setExtraMaterials((prev) => [
                        ...prev,
                        {
                          itemId: chosen.id,
                          itemLabel: `${chosen.code} - ${chosen.name}`,
                          unitId: chosen.unitId,
                          unitSymbol: chosen.unitSymbol,
                          deltaQty: String(Number(extraQty) || 1),
                          unitRate: isAdmin && extraUnitRate.trim() ? extraUnitRate.trim() : undefined,
                          notes: extraNotes.trim(),
                        },
                      ]);
                      setExtraItemId('none');
                      setExtraQty('1');
                      setExtraUnitRate('');
                      setExtraNotes('');
                    }}
                  >
                    Add
                  </Button>
                </div>
              </div>

              {extraMaterials.length > 0 && (
                <div className="space-y-1.5">
                  {extraMaterials.map((em, idx) => (
                    <div
                      key={`${em.itemId}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded border border-border bg-background px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">{em.itemLabel}</p>
                        {em.notes && (
                          <p className="truncate text-[11px] text-muted-foreground">
                            Note: {em.notes}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono font-semibold tabular-nums">
                          {Number(em.deltaQty) > 0 ? '+' : ''}
                          {em.deltaQty} {em.unitSymbol}
                        </span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="size-6"
                              aria-label={`Remove ${em.itemLabel}`}
                              onClick={() =>
                                setExtraMaterials((prev) =>
                                  prev.filter((_, i) => i !== idx),
                                )
                              }
                            >
                              <Trash2 className="size-3.5 text-destructive" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Remove item</TooltipContent>
                        </Tooltip>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </SheetBody>

          <SheetFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCreateSheetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !title.trim() ||
                !scopeDeltaSummary.trim() ||
                createVariationMutation.isPending
              }
              onClick={() =>
                createVariationMutation.mutate({
                  title: title.trim(),
                  description: description.trim() || 'Scope variation initiated',
                  reasonCategory,
                  scopeDeltaSummary: scopeDeltaSummary.trim(),
                  scheduleImpactDays: Number(scheduleImpactDays) || 0,
                  ...(isAdmin
                    ? { costImpactAmount: Number(costImpactAmount) || 0 }
                    : {}),
                      extraMaterialItems:
                        extraMaterials.length > 0
                          ? extraMaterials.map((m) => ({
                              itemId: m.itemId,
                              unitId: m.unitId,
                              deltaQty: m.deltaQty,
                              ...(isAdmin && m.unitRate
                                ? { unitRate: Number(m.unitRate) }
                                : {}),
                              notes: m.notes || undefined,
                            }))
                          : undefined,
                  idempotencyKey: variationAttemptKey,
                })
              }
            >
              {createVariationMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {createVariationMutation.isPending
                ? 'Initiating...'
                : 'Submit Variation'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Dialog: Technical Review */}
      <Dialog open={reviewDialogOpen} onOpenChange={setReviewDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Engineering &amp; Design Review
            </DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {actionTarget?.variationNumber}: {actionTarget?.title}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Action</Label>
              <Select
                value={reviewAction}
                onValueChange={(val) =>
                  setReviewAction(val as 'approve_internal' | 'reject')
                }
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="approve_internal" className="text-xs">
                    Approve Internally &amp; Prepare Quote
                  </SelectItem>
                  <SelectItem value="reject" className="text-xs">
                    Reject Variation Request
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="var-rev-notes" className="text-xs font-semibold">
                Technical Review Notes *
              </Label>
              <Textarea
                id="var-rev-notes"
                rows={3}
                className="text-sm"
                placeholder="Verify hydraulic load, detector spacing, or cable capacity compliance..."
                value={designReviewNotes}
                onChange={(e) => setDesignReviewNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setReviewDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              variant={
                reviewAction === 'approve_internal' ? 'default' : 'destructive'
              }
              disabled={
                !designReviewNotes.trim() || reviewVariationMutation.isPending
              }
              onClick={() =>
                reviewVariationMutation.mutate({
                  action: reviewAction,
                  designReviewNotes: designReviewNotes.trim(),
                })
              }
            >
              {reviewVariationMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {reviewVariationMutation.isPending
                ? 'Processing...'
                : 'Confirm Review'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Record Customer Approval */}
      <Dialog open={customerDialogOpen} onOpenChange={setCustomerDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Record Client Change Order Acceptance
            </DialogTitle>
            <DialogDescription className="text-xs">
              <span className="font-mono">
                {actionTarget?.variationNumber}
              </span>
              : Record signed change order evidence to update the revised
              project baseline.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="cust-evidence" className="text-xs font-semibold">
                Customer Evidence / PO Reference *
              </Label>
              <Textarea
                id="cust-evidence"
                rows={3}
                className="text-sm"
                placeholder="e.g. Signed Change Order #CO-2026-004 received via email from client representative on 2026-11-12..."
                value={customerEvidenceSnapshot}
                onChange={(e) => setCustomerEvidenceSnapshot(e.target.value)}
              />
            </div>

            <PrivateProjectFileInput
              id="var-cust-evidence-file"
              projectId={projectId}
              category="variation_evidence"
              label="Client Change Order File (Optional)"
              fileId={customerEvidenceFileId}
              onFileIdChange={setCustomerEvidenceFileId}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCustomerDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={
                !customerEvidenceSnapshot.trim() ||
                customerApprovalMutation.isPending
              }
              onClick={() =>
                customerApprovalMutation.mutate({
                  customerEvidenceSnapshot: customerEvidenceSnapshot.trim(),
                  customerEvidenceFileId: customerEvidenceFileId || null,
                })
              }
            >
              {customerApprovalMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              {customerApprovalMutation.isPending
                ? 'Recording...'
                : 'Update Baseline'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Revoke Variation */}
      <Dialog open={revokeDialogOpen} onOpenChange={setRevokeDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Revoke Project Variation
            </DialogTitle>
            <DialogDescription className="text-xs">
              <span className="font-mono">
                {actionTarget?.variationNumber}
              </span>
              : Reverse baseline impact and remove un-invoiced variation
              milestone. Blocked if its variation milestone is already invoiced.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label htmlFor="var-revoke-reason" className="text-xs font-semibold">
              Revocation Reason *
            </Label>
            <Textarea
              id="var-revoke-reason"
              rows={3}
              className="text-sm"
              placeholder="Explain why this variation is being revoked..."
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setRevokeDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-9 text-xs"
              disabled={
                revokeReason.trim().length < 3 ||
                revokeVariationMutation.isPending
              }
              onClick={() => revokeVariationMutation.mutate(revokeReason.trim())}
            >
              {revokeVariationMutation.isPending && (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              )}
              Confirm Revoke
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Withdraw Variation */}
      <Dialog
        open={Boolean(withdrawTarget)}
        onOpenChange={(open) => !open && setWithdrawTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Withdraw Project Variation
            </DialogTitle>
            <DialogDescription className="font-mono text-xs tabular-nums">
              {withdrawTarget?.variationNumber}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="var-withdraw-reason" className="text-xs font-semibold">
              Withdrawal Reason * (min 3 chars)
            </Label>
            <Textarea
              id="var-withdraw-reason"
              rows={3}
              className="text-sm"
              placeholder="Explain why this variation is withdrawn before client acceptance..."
              value={withdrawReason}
              onChange={(e) => setWithdrawReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setWithdrawTarget(null)}
            >
              Keep
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-9 text-xs"
              disabled={
                withdrawReason.trim().length < 3 || withdrawMutation.isPending
              }
              onClick={() =>
                withdrawTarget &&
                withdrawMutation.mutate({
                  variationId: withdrawTarget.id,
                  reason: withdrawReason.trim(),
                })
              }
            >
              Confirm Withdraw
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Cancel Variation */}
      <Dialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => !open && setCancelTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              Cancel Project Variation
            </DialogTitle>
            <DialogDescription className="font-mono text-xs tabular-nums">
              {cancelTarget?.variationNumber}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="var-cancel-reason" className="text-xs font-semibold">
              Cancellation Reason * (min 3 chars)
            </Label>
            <Textarea
              id="var-cancel-reason"
              rows={3}
              className="text-sm"
              placeholder="Explain why this variation is cancelled..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCancelTarget(null)}
            >
              Keep
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-9 text-xs"
              disabled={
                cancelReason.trim().length < 3 ||
                cancelVariationMutation.isPending
              }
              onClick={() =>
                cancelTarget &&
                cancelVariationMutation.mutate({
                  variationId: cancelTarget.id,
                  cancellationReason: cancelReason.trim(),
                })
              }
            >
              Confirm Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
