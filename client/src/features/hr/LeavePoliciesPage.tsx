import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Edit2, Info, Plus, Power, ShieldCheck } from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  createLeaveType,
  hrLeaveTypesQuery,
  toggleLeaveTypeActive,
  updateLeaveType,
  type HrLeaveTypeDto,
} from '@/api/hrLeaves';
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
import { Checkbox } from '@/components/ui/checkbox';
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
import { Skeleton } from '@/components/ui/skeleton';

const leaveTypeFormSchema = z.object({
  code: z.string().trim().min(2).max(30),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  isPaid: z.boolean(),
  annualQuotaDays: z.string().trim().min(1),
  allowHalfDay: z.boolean(),
  allowNegativeBalance: z.boolean(),
  includeSandwichedOffDays: z.boolean(),
  maxCarryForwardDays: z.string().trim().min(1),
  maxConsecutiveDays: z.string().trim().optional(),
  requiresDocumentAfterDays: z.string().trim().optional(),
});

type LeaveTypeFormValues = z.infer<typeof leaveTypeFormSchema>;

export function LeavePoliciesPage() {
  const queryClient = useQueryClient();
  const meQuery = useQuery(currentUserQuery);
  const perms = meQuery.data?.permissions ?? [];
  const canManage = perms.includes('system.access.all') || perms.includes('hr.leave.manage');

  const [includeInactive, setIncludeInactive] = useState(true);
  const [editing, setEditing] = useState<HrLeaveTypeDto | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const typesQuery = useQuery(hrLeaveTypesQuery(includeInactive));

  const form = useForm<LeaveTypeFormValues>({
    resolver: zodResolver(leaveTypeFormSchema),
    defaultValues: {
      code: '',
      name: '',
      description: '',
      isPaid: true,
      annualQuotaDays: '12.0',
      allowHalfDay: true,
      allowNegativeBalance: false,
      includeSandwichedOffDays: false,
      maxCarryForwardDays: '0.0',
      maxConsecutiveDays: '',
      requiresDocumentAfterDays: '',
    },
  });

  const openCreate = () => {
    setEditing(null);
    form.reset({
      code: '',
      name: '',
      description: '',
      isPaid: true,
      annualQuotaDays: '12.0',
      allowHalfDay: true,
      allowNegativeBalance: false,
      includeSandwichedOffDays: false,
      maxCarryForwardDays: '0.0',
      maxConsecutiveDays: '',
      requiresDocumentAfterDays: '',
    });
    setDialogOpen(true);
  };

  const openEdit = (lt: HrLeaveTypeDto) => {
    setEditing(lt);
    form.reset({
      code: lt.code,
      name: lt.name,
      description: lt.description ?? '',
      isPaid: lt.isPaid,
      annualQuotaDays: lt.annualQuotaDays,
      allowHalfDay: lt.allowHalfDay,
      allowNegativeBalance: lt.allowNegativeBalance,
      includeSandwichedOffDays: lt.includeSandwichedOffDays,
      maxCarryForwardDays: lt.maxCarryForwardDays,
      maxConsecutiveDays: lt.maxConsecutiveDays ? String(lt.maxConsecutiveDays) : '',
      requiresDocumentAfterDays: lt.requiresDocumentAfterDays ?? '',
    });
    setDialogOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async (vals: LeaveTypeFormValues) => {
      const payload = {
        code: vals.code.trim().toUpperCase(),
        name: vals.name.trim(),
        description: vals.description?.trim() || null,
        isPaid: vals.isPaid,
        annualQuotaDays: vals.annualQuotaDays,
        allowHalfDay: vals.allowHalfDay,
        allowNegativeBalance: vals.allowNegativeBalance,
        includeSandwichedOffDays: vals.includeSandwichedOffDays,
        maxCarryForwardDays: vals.maxCarryForwardDays,
        maxConsecutiveDays: vals.maxConsecutiveDays ? Number(vals.maxConsecutiveDays) : null,
        requiresDocumentAfterDays: vals.requiresDocumentAfterDays || null,
      };
      if (editing) {
        return updateLeaveType(editing.id, { ...payload, expectedVersion: editing.rowVersion });
      }
      return createLeaveType(payload);
    },
    onSuccess: async () => {
      toast.success(editing ? 'Leave policy updated.' : 'Leave policy created.');
      setDialogOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['hr', 'leaves'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not save leave policy.'));
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (lt: HrLeaveTypeDto) => toggleLeaveTypeActive(lt.id, lt.rowVersion),
    onSuccess: async (updated) => {
      toast.success(`${updated.name} is now ${updated.isActive ? 'active' : 'inactive'}.`);
      await queryClient.invalidateQueries({ queryKey: ['hr', 'leaves'] });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'Could not change leave policy status.'));
    },
  });

  const items = typesQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">HR Leave Policies</h1>
          <p className="text-xs text-muted-foreground">
            Configure company leave quotas, half-day permissions, sandwich rules, carry-forward caps, and document thresholds.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox
              checked={includeInactive}
              onCheckedChange={(v) => setIncludeInactive(Boolean(v))}
            />
            Show inactive
          </label>
          {canManage && (
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-1.5 size-4" />
              New Leave Policy
            </Button>
          )}
        </div>
      </div>

      <Alert>
        <Info className="size-4" />
        <AlertTitle>Editable Delegated Default Quotas</AlertTitle>
        <AlertDescription className="text-xs">
          Seeded leave policies (CL 12d, SL 6d, EL 15d, COMP_OFF 0d, LOP unpaid) are editable starter defaults. Adjust annual quotas, carry-forward caps, and sandwich rules anytime to match company HR policy.
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-primary" />
            Configured Leave Types
          </CardTitle>
          <CardDescription>
            Changes to annual quotas apply on the next year initialization or manual balance adjustments.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {typesQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : typesQuery.isError ? (
            <Alert variant="destructive">
              <AlertDescription>{getApiErrorMessage(typesQuery.error)}</AlertDescription>
            </Alert>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Code</th>
                    <th className="py-2 pr-3 font-medium">Policy Name</th>
                    <th className="py-2 pr-3 font-medium">Quota</th>
                    <th className="py-2 pr-3 font-medium">Carry Fwd</th>
                    <th className="py-2 pr-3 font-medium">Rules</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    {canManage && <th className="py-2 text-right font-medium">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((lt) => (
                    <tr key={lt.id} className="border-b last:border-b-0">
                      <td className="py-2.5 pr-3 font-mono font-semibold">{lt.code}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium">{lt.name}</div>
                        {lt.description && (
                          <div className="text-[11px] text-muted-foreground">{lt.description}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-mono">{lt.annualQuotaDays}d</td>
                      <td className="py-2.5 pr-3 font-mono">{lt.maxCarryForwardDays}d</td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge variant={lt.isPaid ? 'secondary' : 'outline'} className="text-[10px]">
                            {lt.isPaid ? 'Paid' : 'Unpaid'}
                          </Badge>
                          {lt.allowHalfDay && (
                            <Badge variant="outline" className="text-[10px]">
                              Half-Day
                            </Badge>
                          )}
                          {lt.includeSandwichedOffDays && (
                            <Badge variant="outline" className="text-[10px]">
                              Sandwich
                            </Badge>
                          )}
                          {lt.allowNegativeBalance && (
                            <Badge variant="outline" className="text-[10px]">
                              Negative OK
                            </Badge>
                          )}
                          {lt.requiresDocumentAfterDays && (
                            <Badge variant="outline" className="text-[10px]">
                              Doc &gt; {lt.requiresDocumentAfterDays}d
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={lt.isActive ? 'default' : 'secondary'}>
                          {lt.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      {canManage && (
                        <td className="py-2.5 text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              onClick={() => openEdit(lt)}
                            >
                              <Edit2 className="mr-1 size-3" />
                              Edit
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              disabled={toggleMutation.isPending}
                              onClick={() => toggleMutation.mutate(lt)}
                            >
                              <Power className="mr-1 size-3" />
                              {lt.isActive ? 'Deactivate' : 'Activate'}
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? `Edit ${editing.code}` : 'New Leave Policy'}</DialogTitle>
            <DialogDescription>
              Half-day increments (0.5) apply to quotas, carry-forward caps, and document thresholds.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit((v) => saveMutation.mutate(v))} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="lt-code">Code</Label>
                <Input id="lt-code" {...form.register('code')} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lt-name">Name</Label>
                <Input id="lt-name" {...form.register('name')} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="lt-desc">Description</Label>
              <Input id="lt-desc" {...form.register('description')} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="lt-quota">Annual Quota (days)</Label>
                <Input id="lt-quota" {...form.register('annualQuotaDays')} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lt-cf">Max Carry-Forward (days)</Label>
                <Input id="lt-cf" {...form.register('maxCarryForwardDays')} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="lt-max-consec">Max Consecutive Days (optional)</Label>
                <Input id="lt-max-consec" placeholder="No limit" {...form.register('maxConsecutiveDays')} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="lt-doc-after">Require Doc After Days (optional)</Label>
                <Input
                  id="lt-doc-after"
                  placeholder="e.g. 2.0"
                  {...form.register('requiresDocumentAfterDays')}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={form.watch('isPaid')}
                  onCheckedChange={(v) => form.setValue('isPaid', Boolean(v))}
                />
                Paid Leave
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={form.watch('allowHalfDay')}
                  onCheckedChange={(v) => form.setValue('allowHalfDay', Boolean(v))}
                />
                Allow Half-Day
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={form.watch('includeSandwichedOffDays')}
                  onCheckedChange={(v) => form.setValue('includeSandwichedOffDays', Boolean(v))}
                />
                Include Sandwiched Off-Days
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={form.watch('allowNegativeBalance')}
                  onCheckedChange={(v) => form.setValue('allowNegativeBalance', Boolean(v))}
                />
                Allow Negative Balance
              </label>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? 'Saving...' : 'Save Policy'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
