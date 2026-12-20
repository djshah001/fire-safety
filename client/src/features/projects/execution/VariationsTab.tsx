import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  CheckCheck,
  FileCheck,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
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
import { PrivateProjectFileInput } from '../components/PrivateProjectFileInput';
import { masterLookupsQuery, type Item } from '@/api/masters';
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
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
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

export function VariationsTab({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const variationsQuery = useQuery(projectVariationsQuery(projectId));

  // Dialogs
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [reviewDialogOpen, setReviewDialogOpen] = useState(false);
  const [customerDialogOpen, setCustomerDialogOpen] = useState(false);
  const [revokeDialogOpen, setRevokeDialogOpen] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');
  const [withdrawTarget, setWithdrawTarget] = useState<ProjectVariation | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [cancelTarget, setCancelTarget] = useState<ProjectVariation | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [customerEvidenceFileId, setCustomerEvidenceFileId] = useState<string | null>(null);
  const [variationAttemptKey, setVariationAttemptKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [selectedVariation, setSelectedVariation] =
    useState<ProjectVariation | null>(null);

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
      deltaQty: string;
      notes: string;
    }>
  >([]);
  const [extraItemId, setExtraItemId] = useState('none');
  const [extraQty, setExtraQty] = useState('1');
  const [extraNotes, setExtraNotes] = useState('');

  const itemsQuery = useQuery({
    ...masterLookupsQuery('items'),
    enabled: createDialogOpen,
  });
  const availableItems = (itemsQuery.data?.items ?? []) as Item[];

  // Form states - Technical Review
  const [reviewAction, setReviewAction] = useState<
    'approve_internal' | 'reject'
  >('approve_internal');
  const [designReviewNotes, setDesignReviewNotes] = useState('');

  // Form states - Customer Approval
  const [customerEvidenceSnapshot, setCustomerEvidenceSnapshot] = useState('');

  const createVariationMutation = useMutation({
    mutationFn: (input: Parameters<typeof createProjectVariation>[1]) =>
      createProjectVariation(projectId, input),
    onSuccess: () => {
      toast.success('Site variation initiated successfully');
      setCreateDialogOpen(false);
      setTitle('');
      setDescription('');
      setScopeDeltaSummary('');
      setScheduleImpactDays('0');
      setCostImpactAmount('0');
      setExtraMaterials([]);
      setExtraItemId('none');
      setExtraQty('1');
      setExtraNotes('');
      setVariationAttemptKey(crypto.randomUUID());
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'variations'],
      });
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
        selectedVariation!.id,
        input,
      ),
    onSuccess: () => {
      toast.success('Technical design review completed');
      setReviewDialogOpen(false);
      setDesignReviewNotes('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'variations'],
      });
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
        selectedVariation!.id,
        input,
      ),
    onSuccess: () => {
      toast.success('Customer variation approval recorded & baseline updated');
      setCustomerDialogOpen(false);
      setCustomerEvidenceSnapshot('');
      setCustomerEvidenceFileId(null);
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'variations'],
      });
      queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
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
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'variations'],
      });
      queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] });
      queryClient.invalidateQueries({
        queryKey: ['inventory', 'material-issue-requests'],
      });
      queryClient.invalidateQueries({
        queryKey: ['procurement', 'requisitions'],
      });
    },
    onError: (err) => {
      toast.error(
        getApiErrorMessage(err, 'Failed to send extra material plan'),
      );
    },
  });

  const revokeVariationMutation = useMutation({
    mutationFn: (reason: string) =>
      revokeProjectVariation(projectId, selectedVariation!.id, { reason }),
    onSuccess: () => {
      toast.success('Variation revoked and commercial baseline recalculated');
      setRevokeDialogOpen(false);
      setRevokeReason('');
      queryClient.invalidateQueries({
        queryKey: ['projects', projectId, 'variations'],
      });
      queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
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
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'variations'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to submit to customer'));
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: (input: { variationId: string; reason: string }) =>
      withdrawProjectVariation(projectId, input.variationId, { reason: input.reason }),
    onSuccess: () => {
      toast.success('Variation withdrawn');
      setWithdrawTarget(null);
      setWithdrawReason('');
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'variations'] });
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
      queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'variations'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Failed to cancel variation'));
    },
  });

  const variations = variationsQuery.data || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            Scope Variations & Deviations
          </h2>
          <p className="text-xs text-muted-foreground">
            Changes to approved design or BOQ triggering schedule review,
            technical authorization, and customer change order baseline.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 text-xs"
          onClick={() => setCreateDialogOpen(true)}
        >
          <Plus className="mr-1.5 size-3.5" />
          Initiate Variation
        </Button>
      </div>

      {variations.length === 0 ? (
        <div className="rounded-md border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-semibold text-foreground">
            No site variations or scope changes initiated
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Record site deviations or client additions here to update the
            revised commercial baseline and extra materials cleanly.
          </p>
          <Button
            size="sm"
            className="mt-4 h-8 text-xs"
            onClick={() => setCreateDialogOpen(true)}
          >
            <Plus className="mr-1.5 size-3.5" />
            Initiate Variation
          </Button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border bg-card">
          <Table>
            <TableHeader className="sticky top-0 z-10 border-b border-border bg-background">
              <TableRow>
                <TableHead className="px-3 py-2 text-xs">Variation #</TableHead>
                <TableHead className="px-3 py-2 text-xs">Title & Reason</TableHead>
                <TableHead className="px-3 py-2 text-xs">Scope Delta</TableHead>
                <TableHead className="px-3 py-2 text-xs">Schedule Delta</TableHead>
                <TableHead className="px-3 py-2 text-xs">Cost Delta</TableHead>
                <TableHead className="px-3 py-2 text-xs">Status</TableHead>
                <TableHead className="px-3 py-2 text-xs">Initiator</TableHead>
                <TableHead className="px-3 py-2 text-right text-xs">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {variations.map((v) => {
                const badge = variationStatusBadges[v.status] || {
                  label: v.status,
                  tone: 'neutral' as SemanticTone,
                };
                return (
                  <TableRow
                    key={v.id}
                    className="transition-colors duration-150 hover:bg-muted/40"
                  >
                    <TableCell className="px-3 py-2 font-mono text-xs font-semibold text-primary tabular-nums">
                      {v.variationNumber}
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      <div>
                        <p className="text-xs font-medium">{v.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {reasonCategoryLabels[v.reasonCategory] ||
                            v.reasonCategory}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate px-3 py-2 text-xs">
                      {v.scopeDeltaSummary}
                    </TableCell>
                    <TableCell className="px-3 py-2 font-mono text-xs tabular-nums">
                      {v.scheduleImpactDays > 0
                        ? `+${v.scheduleImpactDays} days`
                        : '0 days'}
                    </TableCell>
                    <TableCell className="px-3 py-2 font-mono text-xs font-semibold tabular-nums">
                      ₹
                      {Number(v.costImpactAmount).toLocaleString('en-IN', {
                        minimumFractionDigits: 2,
                      })}
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      <Badge
                        variant="outline"
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-medium',
                          SEMANTIC_BADGE_CLASSES[badge.tone],
                        )}
                      >
                        {badge.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-3 py-2 text-xs text-muted-foreground">
                      {v.initiatorName}
                    </TableCell>
                    <TableCell className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1.5">
                          {(v.status === 'draft' ||
                            v.status === 'under_review') && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => {
                                setSelectedVariation(v);
                                setReviewDialogOpen(true);
                              }}
                            >
                              <ShieldCheck className="mr-1 size-3.5" />
                              Review
                            </Button>
                          )}
                          {v.status === 'approved_internal' && (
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
                            v.status === 'submitted_to_customer') && (
                            <Button
                              size="sm"
                              variant="default"
                              className="h-7 text-xs"
                              onClick={() => {
                                setSelectedVariation(v);
                                setCustomerDialogOpen(true);
                              }}
                            >
                              <FileCheck className="mr-1 size-3.5" />
                              Record Client Order
                            </Button>
                          )}
                          {(v.status === 'draft' ||
                            v.status === 'under_review' ||
                            v.status === 'approved_internal' ||
                            v.status === 'submitted_to_customer') && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs"
                              onClick={() => {
                                setWithdrawTarget(v);
                                setWithdrawReason('');
                              }}
                            >
                              Withdraw
                            </Button>
                          )}
                          {(v.status === 'draft' ||
                            v.status === 'under_review' ||
                            v.status === 'rejected' ||
                            v.status === 'withdrawn') && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs text-destructive hover:text-destructive"
                              onClick={() => {
                                setCancelTarget(v);
                                setCancelReason('');
                              }}
                            >
                              Cancel
                            </Button>
                          )}
                          {v.status === 'customer_approved' && (
                            <div className="flex flex-col items-end gap-1">
                              <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                                <CheckCheck className="size-3.5" /> Baseline
                                Updated
                              </span>
                              {(v.extraMaterialItems?.length ?? 0) > 0 &&
                                (!v.materialPlanTriggeredAt ||
                                  (v.materialPlanStatusJsonb ?? []).some(
                                    (s) => s.status === 'failed',
                                  )) && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs"
                                    disabled={triggerMaterialMutation.isPending}
                                    onClick={() =>
                                      triggerMaterialMutation.mutate(v.id)
                                    }
                                  >
                                    {triggerMaterialMutation.isPending && (
                                      <Loader2 className="mr-1 size-3 animate-spin" />
                                    )}
                                    {(v.materialPlanStatusJsonb ?? []).some(
                                      (s) => s.status === 'failed',
                                    )
                                      ? 'Retry Failed Material Lines'
                                      : 'Send Extra Material to Purchase/Store'}
                                  </Button>
                                )}
                              {v.materialPlanTriggeredAt && (
                                <div className="flex flex-wrap justify-end gap-1">
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      'rounded-md px-1.5 py-0 text-xs',
                                      SEMANTIC_BADGE_CLASSES.progress,
                                    )}
                                  >
                                    Material Plan Sent
                                  </Badge>
                                  {(v.materialPlanStatusJsonb ?? []).some(
                                    (s) => Number(s.deltaQty) < 0,
                                  ) && (
                                    <Badge
                                      variant="outline"
                                      className={cn(
                                        'rounded-md px-1.5 py-0 text-xs',
                                        SEMANTIC_BADGE_CLASSES.attention,
                                      )}
                                    >
                                      Return/Deduct Included
                                    </Badge>
                                  )}
                                </div>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 text-xs text-destructive hover:text-destructive"
                                onClick={() => {
                                  setSelectedVariation(v);
                                  setRevokeReason('');
                                  setRevokeDialogOpen(true);
                                }}
                              >
                                <Ban className="mr-1 size-3" />
                                Revoke
                              </Button>
                            </div>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
        </div>
      )}

      {/* Sheet: Initiate Variation */}
      <Sheet open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <SheetContent
          side="right"
          className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl"
        >
          <SheetHeader className="shrink-0 border-b border-border bg-card px-6 py-4 pr-12">
            <SheetTitle className="text-base font-semibold">
              Initiate Project Variation
            </SheetTitle>
            <SheetDescription className="text-xs">
              Draft a scope deviation or client addition with schedule,
              commercial, and extra material impact.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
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

            <div className="grid grid-cols-2 gap-3">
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
              <div className="space-y-1.5">
                <Label htmlFor="var-cost" className="text-xs font-semibold">
                  Estimated Cost Impact (₹)
                </Label>
                <Input
                  id="var-cost"
                  type="number"
                  min="0"
                  step="1000"
                  className="h-9 font-mono text-xs tabular-nums"
                  value={costImpactAmount}
                  onChange={(e) => setCostImpactAmount(e.target.value)}
                />
              </div>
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

            <div className="space-y-2.5 rounded-md border bg-muted/20 p-3">
              <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Extra Material Items (Optional)
              </Label>
              <div className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-6">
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
                <div className="col-span-3">
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="+/- Qty"
                    className="h-8 font-mono text-xs tabular-nums"
                    value={extraQty}
                    onChange={(e) => setExtraQty(e.target.value)}
                  />
                </div>
                <div className="col-span-3">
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
                          itemLabel: `${chosen.code} - ${chosen.name} (${chosen.unitSymbol})`,
                          unitId: chosen.unitId,
                          deltaQty: String(Number(extraQty) || 1),
                          notes: extraNotes.trim(),
                        },
                      ]);
                      setExtraItemId('none');
                      setExtraQty('1');
                      setExtraNotes('');
                    }}
                  >
                    Add
                  </Button>
                </div>
              </div>
              {extraMaterials.length > 0 && (
                <div className="space-y-1">
                  {extraMaterials.map((em, idx) => (
                    <div
                      key={`${em.itemId}-${idx}`}
                      className="flex items-center justify-between rounded border bg-background px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate">{em.itemLabel}</span>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono font-semibold tabular-nums">
                          Qty: {em.deltaQty}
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
          </div>
          <SheetFooter className="shrink-0 flex-row justify-end gap-2 border-t border-border bg-card px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              className="h-9 text-xs"
              onClick={() => setCreateDialogOpen(false)}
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
                  costImpactAmount: Number(costImpactAmount) || 0,
                  extraMaterialItems:
                    extraMaterials.length > 0
                      ? extraMaterials.map((m) => ({
                          itemId: m.itemId,
                          unitId: m.unitId,
                          deltaQty: m.deltaQty,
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
              Engineering & Design Review
            </DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {selectedVariation?.variationNumber}: {selectedVariation?.title}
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
                    Approve Internally & Prepare Quote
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
                {selectedVariation?.variationNumber}
              </span>
              : Record signed change order evidence to update the revised
              commercial baseline.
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
                {selectedVariation?.variationNumber}
              </span>
              : Reverse commercial impact and remove un-invoiced variation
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
