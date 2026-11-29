import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  Check,
  CheckCheck,
  ChevronsUpDown,
  FileCheck,
  GitPullRequest,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  createProjectVariation,
  projectVariationsQuery,
  recordProjectVariationCustomerApproval,
  reviewProjectVariationInternal,
  triggerVariationMaterialPlan,
  type ProjectVariation,
  type VariationStatus,
} from '@/api/execution';
import { masterLookupsQuery, type Item } from '@/api/masters';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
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
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { TRANSITION_FAST } from '@/lib/motion';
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
  const [selectedVariation, setSelectedVariation] =
    useState<ProjectVariation | null>(null);
  const [itemComboboxOpen, setItemComboboxOpen] = useState(false);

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
  const selectedCatalogItem = availableItems.find((i) => i.id === extraItemId);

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
    mutationFn: (input: { customerEvidenceSnapshot: string }) =>
      recordProjectVariationCustomerApproval(
        projectId,
        selectedVariation!.id,
        input,
      ),
    onSuccess: () => {
      toast.success('Customer variation approval recorded & baseline updated');
      setCustomerDialogOpen(false);
      setCustomerEvidenceSnapshot('');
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

  const variations = variationsQuery.data || [];

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={TRANSITION_FAST}
      className="space-y-6"
    >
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
        <div className="rounded-xl border-2 border-dashed p-8 text-center">
          <GitPullRequest className="mx-auto mb-2.5 size-8 text-muted-foreground/50" />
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
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="text-xs">Variation #</TableHead>
                  <TableHead className="text-xs">Title & Reason</TableHead>
                  <TableHead className="text-xs">Scope Delta</TableHead>
                  <TableHead className="text-xs">Schedule Delta</TableHead>
                  <TableHead className="text-xs">Cost Delta</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs">Initiator</TableHead>
                  <TableHead className="text-right text-xs">Actions</TableHead>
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
                      className="transition-colors duration-150 hover:bg-muted/30"
                    >
                      <TableCell className="py-2.5 font-mono text-xs font-semibold text-primary tabular-nums">
                        {v.variationNumber}
                      </TableCell>
                      <TableCell className="py-2.5">
                        <div>
                          <p className="text-xs font-medium">{v.title}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {reasonCategoryLabels[v.reasonCategory] ||
                              v.reasonCategory}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate py-2.5 text-xs">
                        {v.scopeDeltaSummary}
                      </TableCell>
                      <TableCell className="py-2.5 font-mono text-xs tabular-nums">
                        {v.scheduleImpactDays > 0
                          ? `+${v.scheduleImpactDays} days`
                          : '0 days'}
                      </TableCell>
                      <TableCell className="py-2.5 font-mono text-xs font-semibold tabular-nums">
                        ₹
                        {Number(v.costImpactAmount).toLocaleString('en-IN', {
                          minimumFractionDigits: 2,
                        })}
                      </TableCell>
                      <TableCell className="py-2.5">
                        <Badge
                          variant="outline"
                          className={cn(
                            'px-2 py-0.5 text-[11px] font-medium',
                            SEMANTIC_BADGE_CLASSES[badge.tone],
                          )}
                        >
                          {badge.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-2.5 text-xs text-muted-foreground">
                        {v.initiatorName}
                      </TableCell>
                      <TableCell className="py-2.5 text-right">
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
                          {v.status === 'customer_approved' && (
                            <div className="flex flex-col items-end gap-1">
                              <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                                <CheckCheck className="size-3.5" /> Baseline
                                Updated
                              </span>
                              {(v.extraMaterialItems?.length ?? 0) > 0 &&
                                !v.materialPlanTriggeredAt && (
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
                                    Send Extra Material to Purchase/Store
                                  </Button>
                                )}
                              {v.materialPlanTriggeredAt && (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    'px-1.5 py-0 text-[10px]',
                                    SEMANTIC_BADGE_CLASSES.progress,
                                  )}
                                >
                                  Material Plan Sent
                                </Badge>
                              )}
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
        </Card>
      )}

      {/* Dialog: Initiate Variation */}
      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="shrink-0 border-b px-6 py-4 pr-12">
            <DialogTitle className="text-base font-semibold">
              Initiate Project Variation
            </DialogTitle>
            <DialogDescription className="text-xs">
              Draft a scope deviation or client addition with schedule,
              commercial, and extra material impact.
            </DialogDescription>
          </DialogHeader>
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
              <Label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Extra Material Items (Optional)
              </Label>
              <div className="grid grid-cols-12 items-end gap-2">
                <div className="col-span-6">
                  <Popover
                    open={itemComboboxOpen}
                    onOpenChange={setItemComboboxOpen}
                  >
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-expanded={itemComboboxOpen}
                        className="h-8 w-full justify-between px-2.5 text-xs font-normal"
                      >
                        <span className="truncate">
                          {selectedCatalogItem
                            ? `${selectedCatalogItem.code} - ${selectedCatalogItem.name}`
                            : 'Search catalogue item...'}
                        </span>
                        <ChevronsUpDown className="ml-1 size-3.5 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[320px] p-0" align="start">
                      <Command>
                        <CommandInput
                          placeholder="Search by code or name..."
                          className="h-8 text-xs"
                        />
                        <CommandList>
                          <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
                            {itemsQuery.isPending
                              ? 'Loading items...'
                              : 'No catalogue items found.'}
                          </CommandEmpty>
                          <CommandGroup>
                            {availableItems.map((it) => (
                              <CommandItem
                                key={it.id}
                                value={`${it.code} ${it.name} ${it.specification ?? ''}`}
                                className="text-xs"
                                onSelect={() => {
                                  setExtraItemId(it.id);
                                  setItemComboboxOpen(false);
                                }}
                              >
                                <Check
                                  className={cn(
                                    'mr-1.5 size-3.5 shrink-0',
                                    extraItemId === it.id
                                      ? 'opacity-100'
                                      : 'opacity-0',
                                  )}
                                />
                                <div className="min-w-0 flex-1">
                                  <span className="font-mono font-semibold">
                                    {it.code}
                                  </span>{' '}
                                  <span className="truncate">{it.name}</span>
                                </div>
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  {it.unitSymbol}
                                </span>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                </div>
                <div className="col-span-3">
                  <Input
                    type="number"
                    min="0.01"
                    step="0.01"
                    placeholder="Qty"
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
                    disabled={extraItemId === 'none' || Number(extraQty) <= 0}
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
          <DialogFooter className="shrink-0 border-t bg-card px-6 py-3">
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
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
    </motion.div>
  );
}
