import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { Building2, Clock, Edit3, Plus, Power, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  canManageHrMasters,
  createHrDepartment,
  createHrDesignation,
  createHrShift,
  hrDepartmentsQuery,
  hrDesignationsQuery,
  hrShiftsQuery,
  toggleHrDepartmentActive,
  toggleHrDesignationActive,
  toggleHrShiftActive,
  updateHrDepartment,
  updateHrDesignation,
  updateHrShift,
  type HrDepartment,
  type HrDesignation,
  type HrShift,
} from '@/api/hr';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

const departmentSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Code is required.')
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, hyphens, underscores only.'),
  name: z.string().trim().min(2, 'Name must be at least 2 chars.').max(120),
  description: z.string().trim().max(1000).optional(),
});

const designationSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, 'Code is required.')
    .max(30)
    .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, hyphens, underscores only.'),
  name: z.string().trim().min(2, 'Name must be at least 2 chars.').max(120),
  departmentId: z.string().optional(),
});

const shiftSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1, 'Code is required.')
      .max(30)
      .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, hyphens, underscores only.'),
    name: z.string().trim().min(2, 'Name must be at least 2 chars.').max(120),
    startTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Use HH:MM.'),
    endTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Use HH:MM.'),
    isOvernight: z.boolean(),
    breakMinutes: z.number().int().min(0).max(480),
    graceMinutes: z.number().int().min(0).max(240),
    lateMarksPerHalfDay: z.number().int().min(0).max(31),
    minHalfDayMinutes: z.number().int().min(1).max(1440),
    minFullDayMinutes: z.number().int().min(1).max(1440),
    overtimeEligible: z.boolean(),
    overtimeThresholdMinutes: z.number().int().min(1).max(1440),
    isDefault: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (!v.isOvernight && v.endTime <= v.startTime) {
      ctx.addIssue({
        code: 'custom',
        path: ['endTime'],
        message: 'End time must be after start time for same-day shifts.',
      });
    }
    if (v.minFullDayMinutes < v.minHalfDayMinutes) {
      ctx.addIssue({
        code: 'custom',
        path: ['minFullDayMinutes'],
        message: 'Full-day minutes must be >= half-day minutes.',
      });
    }
    if (v.overtimeThresholdMinutes < v.minFullDayMinutes) {
      ctx.addIssue({
        code: 'custom',
        path: ['overtimeThresholdMinutes'],
        message: 'Overtime threshold must be >= full-day minutes.',
      });
    }
  });

type DepartmentForm = z.infer<typeof departmentSchema>;
type DesignationForm = z.infer<typeof designationSchema>;
type ShiftForm = z.infer<typeof shiftSchema>;

export function HrMastersPage() {
  const queryClient = useQueryClient();
  const { data: currentUser } = useQuery(currentUserQuery);
  const canManage = canManageHrMasters(currentUser?.permissions);

  const [activeTab, setActiveTab] = useState<'departments' | 'designations' | 'shifts'>(
    'departments',
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const deptsQuery = useQuery(hrDepartmentsQuery(true));
  const desigsQuery = useQuery(hrDesignationsQuery(true));
  const shiftsQuery = useQuery(hrShiftsQuery(true));

  const departments = deptsQuery.data ?? [];
  const designations = desigsQuery.data ?? [];
  const shifts = shiftsQuery.data ?? [];

  // Department modal
  const [deptDialogOpen, setDeptDialogOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<HrDepartment | null>(null);
  const deptForm = useForm<DepartmentForm>({
    resolver: zodResolver(departmentSchema),
    defaultValues: { code: '', name: '', description: '' },
  });

  // Designation modal
  const [desigDialogOpen, setDesigDialogOpen] = useState(false);
  const [editingDesig, setEditingDesig] = useState<HrDesignation | null>(null);
  const desigForm = useForm<DesignationForm>({
    resolver: zodResolver(designationSchema),
    defaultValues: { code: '', name: '', departmentId: '' },
  });

  // Shift modal
  const [shiftDialogOpen, setShiftDialogOpen] = useState(false);
  const [editingShift, setEditingShift] = useState<HrShift | null>(null);
  const shiftForm = useForm<ShiftForm>({
    resolver: zodResolver(shiftSchema),
    defaultValues: {
      code: '',
      name: '',
      startTime: '09:30',
      endTime: '18:30',
      isOvernight: false,
      breakMinutes: 60,
      graceMinutes: 15,
      lateMarksPerHalfDay: 3,
      minHalfDayMinutes: 240,
      minFullDayMinutes: 480,
      overtimeEligible: false,
      overtimeThresholdMinutes: 540,
      isDefault: false,
    },
  });

  const invalidateHrMasters = async () => {
    await queryClient.invalidateQueries({ queryKey: ['hr', 'masters'] });
  };

  const saveDeptMutation = useMutation({
    mutationFn: async (values: DepartmentForm) => {
      if (editingDept) {
        return updateHrDepartment(editingDept.id, {
          expectedVersion: editingDept.rowVersion,
          code: values.code.trim().toUpperCase(),
          name: values.name.trim(),
          description: values.description?.trim() || null,
        });
      }
      return createHrDepartment({
        code: values.code.trim().toUpperCase(),
        name: values.name.trim(),
        description: values.description?.trim() || null,
      });
    },
    onSuccess: async () => {
      await invalidateHrMasters();
      toast.success(editingDept ? 'Department updated.' : 'Department created.');
      setDeptDialogOpen(false);
      setEditingDept(null);
      setActionError(null);
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err);
      setActionError(msg);
      toast.error(msg);
    },
  });

  const toggleDeptMutation = useMutation({
    mutationFn: (d: HrDepartment) => toggleHrDepartmentActive(d.id, d.rowVersion),
    onSuccess: async (updated) => {
      await invalidateHrMasters();
      setActionError(null);
      toast.success(
        updated.isActive
          ? `Department "${updated.name}" activated.`
          : `Department "${updated.name}" deactivated.`,
      );
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err);
      setActionError(msg);
      toast.error(msg);
    },
  });

  const saveDesigMutation = useMutation({
    mutationFn: async (values: DesignationForm) => {
      if (editingDesig) {
        return updateHrDesignation(editingDesig.id, {
          expectedVersion: editingDesig.rowVersion,
          code: values.code.trim().toUpperCase(),
          name: values.name.trim(),
          departmentId: values.departmentId || null,
        });
      }
      return createHrDesignation({
        code: values.code.trim().toUpperCase(),
        name: values.name.trim(),
        departmentId: values.departmentId || null,
      });
    },
    onSuccess: async () => {
      await invalidateHrMasters();
      toast.success(editingDesig ? 'Designation updated.' : 'Designation created.');
      setDesigDialogOpen(false);
      setEditingDesig(null);
      setActionError(null);
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err);
      setActionError(msg);
      toast.error(msg);
    },
  });

  const toggleDesigMutation = useMutation({
    mutationFn: (d: HrDesignation) => toggleHrDesignationActive(d.id, d.rowVersion),
    onSuccess: async (updated) => {
      await invalidateHrMasters();
      setActionError(null);
      toast.success(
        updated.isActive
          ? `Designation "${updated.name}" activated.`
          : `Designation "${updated.name}" deactivated.`,
      );
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err);
      setActionError(msg);
      toast.error(msg);
    },
  });

  const saveShiftMutation = useMutation({
    mutationFn: async (values: ShiftForm) => {
      const payload = {
        ...values,
        code: values.code.trim().toUpperCase(),
        name: values.name.trim(),
      };
      if (editingShift) {
        return updateHrShift(editingShift.id, {
          ...payload,
          expectedVersion: editingShift.rowVersion,
        });
      }
      return createHrShift(payload);
    },
    onSuccess: async () => {
      await invalidateHrMasters();
      toast.success(editingShift ? 'Shift updated.' : 'Shift created.');
      setShiftDialogOpen(false);
      setEditingShift(null);
      setActionError(null);
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err);
      setActionError(msg);
      toast.error(msg);
    },
  });

  const toggleShiftMutation = useMutation({
    mutationFn: (s: HrShift) => toggleHrShiftActive(s.id, s.rowVersion),
    onSuccess: async (updated) => {
      await invalidateHrMasters();
      setActionError(null);
      toast.success(
        updated.isActive
          ? `Shift "${updated.name}" activated.`
          : `Shift "${updated.name}" deactivated.`,
      );
    },
    onError: (err) => {
      const msg = getApiErrorMessage(err);
      setActionError(msg);
      toast.error(msg);
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Building2 className="size-6 text-primary" />
            HR Departments, Designations &amp; Shifts
          </h1>
          <p className="text-sm text-muted-foreground">
            Configure organization structure and shift timing rules for employee profiles.
          </p>
        </div>
      </div>

      {actionError && (
        <Alert variant="destructive">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
        <TabsList>
          <TabsTrigger value="departments">Departments ({departments.length})</TabsTrigger>
          <TabsTrigger value="designations">Designations ({designations.length})</TabsTrigger>
          <TabsTrigger value="shifts">Shifts ({shifts.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="departments" className="mt-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Departments</CardTitle>
                <CardDescription>
                  Deactivation is blocked while non-exited employees belong to a department.
                </CardDescription>
              </div>
              {canManage && (
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingDept(null);
                    setActionError(null);
                    deptForm.reset({ code: '', name: '', description: '' });
                    setDeptDialogOpen(true);
                  }}
                >
                  <Plus className="mr-1.5 size-3.5" />
                  Add Department
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Status</TableHead>
                    {canManage && <TableHead className="text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {departments.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="font-mono text-xs font-semibold">{d.code}</TableCell>
                      <TableCell className="font-medium text-sm">{d.name}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {d.description || '—'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={d.isActive ? 'default' : 'secondary'}>
                          {d.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </TableCell>
                      {canManage && (
                        <TableCell className="text-right space-x-2 whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingDept(d);
                              setActionError(null);
                              deptForm.reset({
                                code: d.code,
                                name: d.name,
                                description: d.description ?? '',
                              });
                              setDeptDialogOpen(true);
                            }}
                          >
                            <Edit3 className="mr-1 size-3.5" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={toggleDeptMutation.isPending}
                            onClick={() => toggleDeptMutation.mutate(d)}
                          >
                            <Power className="mr-1 size-3.5" />
                            {d.isActive ? 'Deactivate' : 'Activate'}
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="designations" className="mt-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base">Designations</CardTitle>
                <CardDescription>
                  Job titles optionally scoped to a primary HR department.
                </CardDescription>
              </div>
              {canManage && (
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingDesig(null);
                    setActionError(null);
                    desigForm.reset({ code: '', name: '', departmentId: '' });
                    setDesigDialogOpen(true);
                  }}
                >
                  <Plus className="mr-1.5 size-3.5" />
                  Add Designation
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Status</TableHead>
                    {canManage && <TableHead className="text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {designations.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={canManage ? 5 : 4}
                        className="text-center text-xs text-muted-foreground py-8"
                      >
                        No designations configured yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    designations.map((d) => (
                      <TableRow key={d.id}>
                        <TableCell className="font-mono text-xs font-semibold">{d.code}</TableCell>
                        <TableCell className="font-medium text-sm">{d.name}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {d.departmentName || 'All / Unassigned'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={d.isActive ? 'default' : 'secondary'}>
                            {d.isActive ? 'Active' : 'Inactive'}
                          </Badge>
                        </TableCell>
                        {canManage && (
                          <TableCell className="text-right space-x-2 whitespace-nowrap">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingDesig(d);
                                setActionError(null);
                                desigForm.reset({
                                  code: d.code,
                                  name: d.name,
                                  departmentId: d.departmentId ?? '',
                                });
                                setDesigDialogOpen(true);
                              }}
                            >
                              <Edit3 className="mr-1 size-3.5" />
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={toggleDesigMutation.isPending}
                              onClick={() => toggleDesigMutation.mutate(d)}
                            >
                              <Power className="mr-1 size-3.5" />
                              {d.isActive ? 'Deactivate' : 'Activate'}
                            </Button>
                          </TableCell>
                        )}
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="shifts" className="mt-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Clock className="size-4 text-primary" />
                  Shift Definitions
                </CardTitle>
                <CardDescription>
                  The active default shift cannot be deactivated until another active shift is marked default.
                </CardDescription>
              </div>
              {canManage && (
                <Button
                  size="sm"
                  onClick={() => {
                    setEditingShift(null);
                    setActionError(null);
                    shiftForm.reset({
                      code: '',
                      name: '',
                      startTime: '09:30',
                      endTime: '18:30',
                      isOvernight: false,
                      breakMinutes: 60,
                      graceMinutes: 15,
                      lateMarksPerHalfDay: 3,
                      minHalfDayMinutes: 240,
                      minFullDayMinutes: 480,
                      overtimeEligible: false,
                      overtimeThresholdMinutes: 540,
                      isDefault: false,
                    });
                    setShiftDialogOpen(true);
                  }}
                >
                  <Plus className="mr-1.5 size-3.5" />
                  Add Shift
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Shift Name</TableHead>
                    <TableHead>Hours</TableHead>
                    <TableHead>Grace / Break</TableHead>
                    <TableHead>Status</TableHead>
                    {canManage && <TableHead className="text-right">Actions</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shifts.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-mono text-xs font-semibold">{s.code}</TableCell>
                      <TableCell className="text-sm font-medium">
                        <div className="flex items-center gap-2">
                          <span>{s.name}</span>
                          {s.isDefault && (
                            <Badge variant="outline" className="gap-1 text-[10px]">
                              <ShieldCheck className="size-3 text-primary" />
                              Default
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {s.startTime} – {s.endTime}
                        {s.isOvernight ? ' (+1d)' : ''}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        Grace {s.graceMinutes}m · Break {s.breakMinutes}m
                      </TableCell>
                      <TableCell>
                        <Badge variant={s.isActive ? 'default' : 'secondary'}>
                          {s.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </TableCell>
                      {canManage && (
                        <TableCell className="text-right space-x-2 whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditingShift(s);
                              setActionError(null);
                              shiftForm.reset({
                                code: s.code,
                                name: s.name,
                                startTime: s.startTime,
                                endTime: s.endTime,
                                isOvernight: s.isOvernight,
                                breakMinutes: s.breakMinutes,
                                graceMinutes: s.graceMinutes,
                                lateMarksPerHalfDay: s.lateMarksPerHalfDay,
                                minHalfDayMinutes: s.minHalfDayMinutes,
                                minFullDayMinutes: s.minFullDayMinutes,
                                overtimeEligible: s.overtimeEligible,
                                overtimeThresholdMinutes: s.overtimeThresholdMinutes,
                                isDefault: s.isDefault,
                              });
                              setShiftDialogOpen(true);
                            }}
                          >
                            <Edit3 className="mr-1 size-3.5" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={toggleShiftMutation.isPending || (s.isDefault && s.isActive)}
                            title={
                              s.isDefault && s.isActive
                                ? 'Mark another active shift as default before deactivating'
                                : undefined
                            }
                            onClick={() => toggleShiftMutation.mutate(s)}
                          >
                            <Power className="mr-1 size-3.5" />
                            {s.isActive ? 'Deactivate' : 'Activate'}
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Department Dialog */}
      <Dialog open={deptDialogOpen} onOpenChange={setDeptDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingDept ? 'Edit Department' : 'Add Department'}</DialogTitle>
            <DialogDescription>Manage company HR department codes and names.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={deptForm.handleSubmit((v) => saveDeptMutation.mutate(v))}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="dept-code">Code *</Label>
              <Input id="dept-code" {...deptForm.register('code')} />
              {deptForm.formState.errors.code && (
                <p className="text-xs text-destructive">{deptForm.formState.errors.code.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dept-name">Name *</Label>
              <Input id="dept-name" {...deptForm.register('name')} />
              {deptForm.formState.errors.name && (
                <p className="text-xs text-destructive">{deptForm.formState.errors.name.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dept-desc">Description</Label>
              <Textarea id="dept-desc" rows={2} {...deptForm.register('description')} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDeptDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveDeptMutation.isPending}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Designation Dialog */}
      <Dialog open={desigDialogOpen} onOpenChange={setDesigDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingDesig ? 'Edit Designation' : 'Add Designation'}</DialogTitle>
            <DialogDescription>Manage job designations and department links.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={desigForm.handleSubmit((v) => saveDesigMutation.mutate(v))}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="desig-code">Code *</Label>
              <Input id="desig-code" {...desigForm.register('code')} />
              {desigForm.formState.errors.code && (
                <p className="text-xs text-destructive">
                  {desigForm.formState.errors.code.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="desig-name">Title *</Label>
              <Input id="desig-name" {...desigForm.register('name')} />
              {desigForm.formState.errors.name && (
                <p className="text-xs text-destructive">
                  {desigForm.formState.errors.name.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="desig-dept">Department (optional)</Label>
              <Controller
                control={desigForm.control}
                name="departmentId"
                render={({ field }) => (
                  <Select
                    value={field.value || 'none'}
                    onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                  >
                    <SelectTrigger id="desig-dept">
                      <SelectValue placeholder="All / Unassigned" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">All / Unassigned</SelectItem>
                      {departments
                        .filter((d) => d.isActive)
                        .map((d) => (
                          <SelectItem key={d.id} value={d.id}>
                            {d.code} · {d.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDesigDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveDesigMutation.isPending}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Shift Dialog */}
      <Dialog open={shiftDialogOpen} onOpenChange={setShiftDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingShift ? 'Edit Shift' : 'Add Shift'}</DialogTitle>
            <DialogDescription>Configure shift start/end times and thresholds.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={shiftForm.handleSubmit((v) => saveShiftMutation.mutate(v))}
            className="space-y-4"
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="shift-code">Code *</Label>
                <Input id="shift-code" {...shiftForm.register('code')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-name">Name *</Label>
                <Input id="shift-name" {...shiftForm.register('name')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-start">Start Time (HH:MM) *</Label>
                <Input id="shift-start" {...shiftForm.register('startTime')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-end">End Time (HH:MM) *</Label>
                <Input id="shift-end" {...shiftForm.register('endTime')} />
                {shiftForm.formState.errors.endTime && (
                  <p className="text-xs text-destructive">
                    {shiftForm.formState.errors.endTime.message}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-break">Break (min)</Label>
                <Input id="shift-break" type="number" {...shiftForm.register('breakMinutes', { valueAsNumber: true })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-grace">Grace (min)</Label>
                <Input id="shift-grace" type="number" {...shiftForm.register('graceMinutes', { valueAsNumber: true })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-half">Min Half-Day (min)</Label>
                <Input
                  id="shift-half"
                  type="number"
                  {...shiftForm.register('minHalfDayMinutes', { valueAsNumber: true })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-full">Min Full-Day (min)</Label>
                <Input
                  id="shift-full"
                  type="number"
                  {...shiftForm.register('minFullDayMinutes', { valueAsNumber: true })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-late">Late Marks / Half-Day</Label>
                <Input
                  id="shift-late"
                  type="number"
                  {...shiftForm.register('lateMarksPerHalfDay', { valueAsNumber: true })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="shift-ot-min">OT Threshold (min)</Label>
                <Input
                  id="shift-ot-min"
                  type="number"
                  {...shiftForm.register('overtimeThresholdMinutes', { valueAsNumber: true })}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              <Controller
                control={shiftForm.control}
                name="isOvernight"
                render={({ field }) => (
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(Boolean(v))}
                    />
                    Overnight shift
                  </label>
                )}
              />
              <Controller
                control={shiftForm.control}
                name="overtimeEligible"
                render={({ field }) => (
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(Boolean(v))}
                    />
                    Overtime eligible
                  </label>
                )}
              />
              <Controller
                control={shiftForm.control}
                name="isDefault"
                render={({ field }) => (
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(Boolean(v))}
                    />
                    Default company shift
                  </label>
                )}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setShiftDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveShiftMutation.isPending}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
