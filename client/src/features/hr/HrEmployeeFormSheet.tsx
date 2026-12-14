import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { Controller, useForm } from 'react-hook-form';
import { ShieldAlert, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorCode, getApiErrorMessage } from '@/api/client';
import {
  canManageHrEmployees,
  canReadHrSensitive,
  createHrEmployee,
  hrEmployeesQuery,
  hrLinkableUsersQuery,
  hrMastersLookupsQuery,
  updateHrEmployee,
  type HrEmployeeDetail,
  type HrEmployeePayload,
  type HrEmploymentStatus,
  type HrEmploymentType,
  type HrGender,
} from '@/api/hr';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isMaskedPlaceholder(value?: string): boolean {
  return Boolean(value && /[•*]|X{3,}/i.test(value));
}

export const hrEmployeeFormSchema = z
  .object({
    employeeCode: z
      .string()
      .trim()
      .min(1, 'Employee code is required.')
      .max(50, 'Max 50 characters.')
      .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens, or underscores only.'),
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters.')
      .max(160, 'Max 160 characters.'),
    employmentType: z.enum([
      'permanent',
      'contract',
      'field_technician',
      'intern',
      'consultant',
    ]),
    employmentStatus: z.enum([
      'active',
      'probation',
      'on_notice',
      'exited',
      'suspended',
    ]),
    joiningDate: z
      .string()
      .trim()
      .regex(ISO_DATE_REGEX, 'Joining date is required (YYYY-MM-DD).'),
    probationEndDate: z.string().trim().optional(),
    confirmationDate: z.string().trim().optional(),
    resignationDate: z.string().trim().optional(),
    exitDate: z.string().trim().optional(),
    biometricUserId: z.string().trim().max(64).optional(),
    userId: z.string().optional(),
    branchId: z.string().optional(),
    departmentId: z.string().optional(),
    designationId: z.string().optional(),
    defaultShiftId: z.string().optional(),
    reportingManagerEmployeeId: z.string().optional(),
    workEmail: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || z.email().safeParse(v).success, 'Enter a valid work email.'),
    personalEmail: z
      .string()
      .trim()
      .optional()
      .refine((v) => !v || z.email().safeParse(v).success, 'Enter a valid personal email.'),
    phone: z.string().trim().max(20).optional(),
    alternatePhone: z.string().trim().max(20).optional(),
    dateOfBirth: z.string().trim().optional(),
    gender: z.enum(['', 'male', 'female', 'other', 'prefer_not_to_say']).optional(),
    emergencyContactName: z.string().trim().max(120).optional(),
    emergencyContactPhone: z.string().trim().max(20).optional(),
    emergencyContactRelation: z.string().trim().max(60).optional(),
    currentAddress: z.string().trim().max(2000).optional(),
    permanentAddress: z.string().trim().max(2000).optional(),
    notes: z.string().trim().max(4000).optional(),
    pan: z
      .string()
      .trim()
      .optional()
      .refine(
        (v) => !v || PAN_REGEX.test(v.toUpperCase()),
        'PAN must match format AAAAA9999A.',
      ),
    aadhaarLast4: z
      .string()
      .trim()
      .optional()
      .superRefine((v, ctx) => {
        if (!v) return;
        if (/^[0-9]{12}$/.test(v)) {
          ctx.addIssue({
            code: 'custom',
            message: 'Enter only the last 4 digits of Aadhaar (never all 12 digits).',
          });
          return;
        }
        if (!/^[0-9]{4}$/.test(v)) {
          ctx.addIssue({
            code: 'custom',
            message: 'Aadhaar last 4 must be exactly 4 numeric digits.',
          });
        }
      }),
    pfUan: z.string().trim().max(20).optional(),
    esicNumber: z.string().trim().max(30).optional(),
    bankAccountHolderName: z
      .string()
      .trim()
      .max(160)
      .optional()
      .refine((v) => !isMaskedPlaceholder(v), 'Cannot submit masked placeholder.'),
    bankName: z
      .string()
      .trim()
      .max(120)
      .optional()
      .refine((v) => !isMaskedPlaceholder(v), 'Cannot submit masked placeholder.'),
    bankBranch: z
      .string()
      .trim()
      .max(120)
      .optional()
      .refine((v) => !isMaskedPlaceholder(v), 'Cannot submit masked placeholder.'),
    bankAccountNumber: z
      .string()
      .trim()
      .max(40)
      .optional()
      .refine((v) => !isMaskedPlaceholder(v), 'Cannot submit masked placeholder.'),
    bankIfscCode: z
      .string()
      .trim()
      .optional()
      .refine((v) => !isMaskedPlaceholder(v), 'Cannot submit masked placeholder.')
      .refine(
        (v) => !v || IFSC_REGEX.test(v.toUpperCase()),
        'IFSC code must be 11 characters (e.g. SBIN0001234).',
      ),
    upiId: z
      .string()
      .trim()
      .max(100)
      .optional()
      .refine((v) => !isMaskedPlaceholder(v), 'Cannot submit masked placeholder.'),
  })
  .superRefine((data, ctx) => {
    if (data.employmentStatus === 'exited' && !data.exitDate?.trim()) {
      ctx.addIssue({
        code: 'custom',
        path: ['exitDate'],
        message: 'Exit date is required when employment status is exited.',
      });
    }
    if (data.confirmationDate && data.confirmationDate < data.joiningDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmationDate'],
        message: 'Confirmation date must be on or after joining date.',
      });
    }
    if (data.resignationDate && data.resignationDate < data.joiningDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['resignationDate'],
        message: 'Resignation date must be on or after joining date.',
      });
    }
    if (data.exitDate && data.exitDate < data.joiningDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['exitDate'],
        message: 'Exit date must be on or after joining date.',
      });
    }
  });

export type HrEmployeeFormValues = z.infer<typeof hrEmployeeFormSchema>;

function getDefaultValues(employee?: HrEmployeeDetail | null): HrEmployeeFormValues {
  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  if (!employee) {
    return {
      employeeCode: '',
      fullName: '',
      employmentType: 'permanent',
      employmentStatus: 'active',
      joiningDate: todayIst,
      probationEndDate: '',
      confirmationDate: '',
      resignationDate: '',
      exitDate: '',
      biometricUserId: '',
      userId: '',
      branchId: '',
      departmentId: '',
      designationId: '',
      defaultShiftId: '',
      reportingManagerEmployeeId: '',
      workEmail: '',
      personalEmail: '',
      phone: '',
      alternatePhone: '',
      dateOfBirth: '',
      gender: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      emergencyContactRelation: '',
      currentAddress: '',
      permanentAddress: '',
      notes: '',
      pan: '',
      aadhaarLast4: '',
      pfUan: '',
      esicNumber: '',
      bankAccountHolderName: '',
      bankName: '',
      bankBranch: '',
      bankAccountNumber: '',
      bankIfscCode: '',
      upiId: '',
    };
  }

  return {
    employeeCode: employee.employeeCode,
    fullName: employee.fullName,
    employmentType: employee.employmentType,
    employmentStatus: employee.employmentStatus,
    joiningDate: employee.joiningDate,
    probationEndDate: employee.probationEndDate ?? '',
    confirmationDate: employee.confirmationDate ?? '',
    resignationDate: employee.resignationDate ?? '',
    exitDate: employee.exitDate ?? '',
    biometricUserId: employee.biometricUserId ?? '',
    userId: employee.userId ?? '',
    branchId: employee.branchId ?? '',
    departmentId: employee.departmentId ?? '',
    designationId: employee.designationId ?? '',
    defaultShiftId: employee.defaultShiftId ?? '',
    reportingManagerEmployeeId: employee.reportingManagerEmployeeId ?? '',
    workEmail: employee.workEmail ?? '',
    personalEmail: employee.personalEmail ?? '',
    phone: employee.phone ?? '',
    alternatePhone: employee.alternatePhone ?? '',
    dateOfBirth: employee.dateOfBirth ?? '',
    gender: employee.gender ?? '',
    emergencyContactName: employee.emergencyContactName ?? '',
    emergencyContactPhone: employee.emergencyContactPhone ?? '',
    emergencyContactRelation: employee.emergencyContactRelation ?? '',
    currentAddress: employee.currentAddress ?? '',
    permanentAddress: employee.permanentAddress ?? '',
    notes: employee.notes ?? '',
    pan: employee.pan ?? '',
    aadhaarLast4: employee.aadhaarLast4 ?? '',
    pfUan: employee.pfUan ?? '',
    esicNumber: employee.esicNumber ?? '',
    // Keep bank inputs blank on Edit so masked strings are never re-submitted
    bankAccountHolderName: '',
    bankName: '',
    bankBranch: '',
    bankAccountNumber: '',
    bankIfscCode: '',
    upiId: '',
  };
}

export function buildHrEmployeeMutationPayload(
  values: HrEmployeeFormValues,
  options: {
    isEdit: boolean;
    canWriteSensitive: boolean;
    clearBankDetails: boolean;
  },
): HrEmployeePayload {
  const optStr = (v?: string) => {
    const t = v?.trim();
    return t ? t : null;
  };

  const payload: HrEmployeePayload = {
    employeeCode: values.employeeCode.trim().toUpperCase(),
    fullName: values.fullName.trim(),
    employmentType: values.employmentType as HrEmploymentType,
    employmentStatus: values.employmentStatus as HrEmploymentStatus,
    joiningDate: values.joiningDate,
    probationEndDate: optStr(values.probationEndDate),
    confirmationDate: optStr(values.confirmationDate),
    resignationDate: optStr(values.resignationDate),
    exitDate: optStr(values.exitDate),
    biometricUserId: optStr(values.biometricUserId),
    userId: optStr(values.userId),
    branchId: optStr(values.branchId),
    departmentId: optStr(values.departmentId),
    designationId: optStr(values.designationId),
    defaultShiftId: optStr(values.defaultShiftId),
    reportingManagerEmployeeId: optStr(values.reportingManagerEmployeeId),
    workEmail: optStr(values.workEmail),
    phone: optStr(values.phone),
    notes: optStr(values.notes),
  };

  if (options.canWriteSensitive) {
    payload.personalEmail = optStr(values.personalEmail);
    payload.alternatePhone = optStr(values.alternatePhone);
    payload.dateOfBirth = optStr(values.dateOfBirth);
    payload.gender = (values.gender || null) as HrGender | null;
    payload.emergencyContactName = optStr(values.emergencyContactName);
    payload.emergencyContactPhone = optStr(values.emergencyContactPhone);
    payload.emergencyContactRelation = optStr(values.emergencyContactRelation);
    payload.currentAddress = optStr(values.currentAddress);
    payload.permanentAddress = optStr(values.permanentAddress);
    payload.pan = values.pan?.trim() ? values.pan.trim().toUpperCase() : null;
    payload.aadhaarLast4 = optStr(values.aadhaarLast4);
    payload.pfUan = optStr(values.pfUan);
    payload.esicNumber = optStr(values.esicNumber);

    if (options.isEdit) {
      if (options.clearBankDetails) {
        payload.bankAccountHolderName = '';
        payload.bankName = '';
        payload.bankBranch = '';
        payload.bankAccountNumber = '';
        payload.bankIfscCode = '';
        payload.upiId = '';
      } else {
        if (values.bankAccountHolderName?.trim()) {
          payload.bankAccountHolderName = values.bankAccountHolderName.trim();
        }
        if (values.bankName?.trim()) {
          payload.bankName = values.bankName.trim();
        }
        if (values.bankBranch?.trim()) {
          payload.bankBranch = values.bankBranch.trim();
        }
        if (values.bankAccountNumber?.trim()) {
          payload.bankAccountNumber = values.bankAccountNumber.trim();
        }
        if (values.bankIfscCode?.trim()) {
          payload.bankIfscCode = values.bankIfscCode.trim().toUpperCase();
        }
        if (values.upiId?.trim()) {
          payload.upiId = values.upiId.trim();
        }
      }
    } else {
      if (values.bankAccountHolderName?.trim()) {
        payload.bankAccountHolderName = values.bankAccountHolderName.trim();
      }
      if (values.bankName?.trim()) {
        payload.bankName = values.bankName.trim();
      }
      if (values.bankBranch?.trim()) {
        payload.bankBranch = values.bankBranch.trim();
      }
      if (values.bankAccountNumber?.trim()) {
        payload.bankAccountNumber = values.bankAccountNumber.trim();
      }
      if (values.bankIfscCode?.trim()) {
        payload.bankIfscCode = values.bankIfscCode.trim().toUpperCase();
      }
      if (values.upiId?.trim()) {
        payload.upiId = values.upiId.trim();
      }
    }
  }

  return payload;
}

export function HrEmployeeFormSheet({
  open,
  onOpenChange,
  employee,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee?: HrEmployeeDetail | null;
  onSuccess?: (saved: HrEmployeeDetail) => void;
}) {
  const queryClient = useQueryClient();
  const { data: currentUser } = useQuery(currentUserQuery);
  const canManage = canManageHrEmployees(currentUser?.permissions);
  const canSensitive = canReadHrSensitive(currentUser?.permissions);
  const canWriteSensitive = canManage && canSensitive;
  const isEdit = Boolean(employee);

  const [activeTab, setActiveTab] = useState<'core' | 'personal' | 'statutory' | 'bank'>('core');
  const [clearBankDetails, setClearBankDetails] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [openAdvancesPrompt, setOpenAdvancesPrompt] = useState<{
    openAdvanceCount: number;
    totalRemainingBalance: string;
    advanceNumbers: string[];
    message: string;
  } | null>(null);
  const [acknowledgeOpenAdvances, setAcknowledgeOpenAdvances] = useState(false);

  const lookupsQuery = useQuery({
    ...hrMastersLookupsQuery(),
    enabled: open,
  });

  const linkableUsersQuery = useQuery({
    ...hrLinkableUsersQuery(employee?.id, open && canManage),
  });

  const managersQuery = useQuery({
    ...hrEmployeesQuery({ page: 1, pageSize: 100, sort: 'fullName', direction: 'asc' }),
    enabled: open,
  });

  const form = useForm<HrEmployeeFormValues>({
    resolver: zodResolver(hrEmployeeFormSchema),
    defaultValues: getDefaultValues(employee),
  });

  useEffect(() => {
    if (open) {
      form.reset(getDefaultValues(employee));
      setClearBankDetails(false);
      setServerError(null);
      setOpenAdvancesPrompt(null);
      setAcknowledgeOpenAdvances(false);
      setActiveTab('core');
    }
  }, [open, employee, form]);

  const mutation = useMutation({
    mutationFn: async (values: HrEmployeeFormValues) => {
      const payload = buildHrEmployeeMutationPayload(values, {
        isEdit,
        canWriteSensitive,
        clearBankDetails,
      });
      if (employee) {
        return updateHrEmployee(employee.id, {
          ...payload,
          ...(acknowledgeOpenAdvances ? { acknowledgeOpenAdvances: true } : {}),
          expectedVersion: employee.rowVersion,
        });
      }
      return createHrEmployee(payload);
    },
    onSuccess: async (saved) => {
      setOpenAdvancesPrompt(null);
      setAcknowledgeOpenAdvances(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['hr', 'employees'] }),
        queryClient.invalidateQueries({ queryKey: ['hr', 'linkable-users'] }),
      ]);
      toast.success(
        isEdit
          ? `Employee ${saved.fullName} updated.`
          : `Employee ${saved.fullName} added.`,
      );
      onOpenChange(false);
      onSuccess?.(saved);
    },
    onError: (err) => {
      const code = getApiErrorCode(err);
      const message = getApiErrorMessage(err, 'Failed to save HR employee profile.');
      if (code === 'OPEN_EMPLOYEE_ADVANCES_REQUIRE_ACKNOWLEDGMENT' && axios.isAxiosError(err)) {
        const details = (err.response?.data?.error as { details?: Record<string, unknown> } | undefined)
          ?.details;
        setOpenAdvancesPrompt({
          openAdvanceCount: Number(details?.openAdvanceCount ?? 0),
          totalRemainingBalance: String(details?.totalRemainingBalance ?? '0.00'),
          advanceNumbers: Array.isArray(details?.advanceNumbers)
            ? details.advanceNumbers.map(String)
            : [],
          message,
        });
        setServerError(null);
        toast.warning('Acknowledge open salary advances before marking exited.');
        return;
      }
      setServerError(message);
      toast.error(message);
    },
  });

  const lookups = lookupsQuery.data;
  const linkableUsers = linkableUsersQuery.data ?? [];
  const managerChoices = (managersQuery.data?.items ?? []).filter(
    (m) => m.id !== employee?.id,
  );
  const watchedStatus = form.watch('employmentStatus');

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-3xl h-full flex flex-col p-0 gap-0">
        <SheetHeader className="p-6 border-b shrink-0 pr-14 space-y-1 bg-card">
          <SheetTitle className="text-lg font-semibold">
            {isEdit ? `Edit Employee · ${employee?.employeeCode}` : 'Add HR Employee'}
          </SheetTitle>
          <SheetDescription className="text-xs text-muted-foreground">
            {isEdit
              ? 'Update profile, shift, reporting manager, or statutory/bank details.'
              : 'Register a staff member, field technician, or ERP user in the HR directory.'}
          </SheetDescription>
        </SheetHeader>

        <form
          onSubmit={form.handleSubmit((values) => {
            setServerError(null);
            mutation.mutate(values);
          })}
          className="flex-1 flex flex-col min-h-0"
        >
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as typeof activeTab)}
            className="flex-1 flex flex-col min-h-0 gap-0"
          >
            <div className="px-6 py-2.5 border-b bg-muted/20 shrink-0">
              <TabsList className="w-full justify-start">
                <TabsTrigger value="core">Core &amp; Job</TabsTrigger>
                <TabsTrigger value="personal">Personal &amp; Contact</TabsTrigger>
                {canWriteSensitive && (
                  <>
                    <TabsTrigger value="statutory">Statutory</TabsTrigger>
                    <TabsTrigger value="bank">Salary Bank</TabsTrigger>
                  </>
                )}
              </TabsList>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {serverError && (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">{serverError}</AlertDescription>
                </Alert>
              )}

              {openAdvancesPrompt && watchedStatus === 'exited' && (
                <Alert variant="destructive">
                  <ShieldAlert className="size-4" />
                  <AlertTitle className="text-xs font-semibold">
                    Open Salary Advances Require Acknowledgment
                  </AlertTitle>
                  <AlertDescription className="mt-1 space-y-2 text-xs">
                    <p>{openAdvancesPrompt.message}</p>
                    {openAdvancesPrompt.advanceNumbers.length > 0 && (
                      <p className="font-mono">
                        Advances: {openAdvancesPrompt.advanceNumbers.join(', ')} (Total ₹
                        {openAdvancesPrompt.totalRemainingBalance})
                      </p>
                    )}
                    <label className="flex items-start gap-2 pt-1 font-medium cursor-pointer">
                      <Checkbox
                        checked={acknowledgeOpenAdvances}
                        onCheckedChange={(v) => setAcknowledgeOpenAdvances(Boolean(v))}
                      />
                      <span>
                        Acknowledge open advance balance (₹{openAdvancesPrompt.totalRemainingBalance}) and mark employee exited; final payroll will recover up to available net pay and audit the exit.
                      </span>
                    </label>
                  </AlertDescription>
                </Alert>
              )}

              <TabsContent value="core" className="space-y-4 mt-0">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="hr-emp-code">Employee Code *</Label>
                    <Input
                      id="hr-emp-code"
                      placeholder="e.g. EMP-001"
                      {...form.register('employeeCode')}
                    />
                    {form.formState.errors.employeeCode && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.employeeCode.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-emp-name">Full Name *</Label>
                    <Input
                      id="hr-emp-name"
                      placeholder="e.g. Aarav Mehta"
                      {...form.register('fullName')}
                    />
                    {form.formState.errors.fullName && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.fullName.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-emp-type">Employment Type *</Label>
                    <Controller
                      control={form.control}
                      name="employmentType"
                      render={({ field }) => (
                        <Select value={field.value} onValueChange={field.onChange}>
                          <SelectTrigger id="hr-emp-type">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="permanent">Permanent</SelectItem>
                            <SelectItem value="contract">Contract</SelectItem>
                            <SelectItem value="field_technician">Field Technician</SelectItem>
                            <SelectItem value="intern">Intern</SelectItem>
                            <SelectItem value="consultant">Consultant</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-emp-status">Employment Status *</Label>
                    <Controller
                      control={form.control}
                      name="employmentStatus"
                      render={({ field }) => (
                        <Select value={field.value} onValueChange={field.onChange}>
                          <SelectTrigger id="hr-emp-status">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="active">Active</SelectItem>
                            <SelectItem value="probation">Probation</SelectItem>
                            <SelectItem value="on_notice">On Notice</SelectItem>
                            <SelectItem value="suspended">Suspended</SelectItem>
                            <SelectItem value="exited">Exited</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-joining-date">Joining Date *</Label>
                    <Input
                      id="hr-joining-date"
                      type="date"
                      {...form.register('joiningDate')}
                    />
                    {form.formState.errors.joiningDate && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.joiningDate.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-exit-date">
                      Exit Date {watchedStatus === 'exited' ? '*' : ''}
                    </Label>
                    <Input id="hr-exit-date" type="date" {...form.register('exitDate')} />
                    {form.formState.errors.exitDate && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.exitDate.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-probation-end">Probation End Date</Label>
                    <Input
                      id="hr-probation-end"
                      type="date"
                      {...form.register('probationEndDate')}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-confirmation-date">Confirmation Date</Label>
                    <Input
                      id="hr-confirmation-date"
                      type="date"
                      {...form.register('confirmationDate')}
                    />
                    {form.formState.errors.confirmationDate && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.confirmationDate.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-resignation-date">Resignation Date</Label>
                    <Input
                      id="hr-resignation-date"
                      type="date"
                      {...form.register('resignationDate')}
                    />
                    {form.formState.errors.resignationDate && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.resignationDate.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-biometric-id">Biometric User ID</Label>
                    <Input
                      id="hr-biometric-id"
                      placeholder="e.g. 0042 (never reused)"
                      {...form.register('biometricUserId')}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-branch">Branch</Label>
                    <Controller
                      control={form.control}
                      name="branchId"
                      render={({ field }) => (
                        <Select
                          value={field.value || 'none'}
                          onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                        >
                          <SelectTrigger id="hr-branch">
                            <SelectValue placeholder="Select branch" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned</SelectItem>
                            {(lookups?.branches ?? []).map((b) => (
                              <SelectItem key={b.id} value={b.id}>
                                {b.code} · {b.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-department">Department</Label>
                    <Controller
                      control={form.control}
                      name="departmentId"
                      render={({ field }) => (
                        <Select
                          value={field.value || 'none'}
                          onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                        >
                          <SelectTrigger id="hr-department">
                            <SelectValue placeholder="Select department" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned</SelectItem>
                            {(lookups?.departments ?? []).map((d) => (
                              <SelectItem key={d.id} value={d.id}>
                                {d.code} · {d.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-designation">Designation</Label>
                    <Controller
                      control={form.control}
                      name="designationId"
                      render={({ field }) => (
                        <Select
                          value={field.value || 'none'}
                          onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                        >
                          <SelectTrigger id="hr-designation">
                            <SelectValue placeholder="Select designation" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned</SelectItem>
                            {(lookups?.designations ?? []).map((d) => (
                              <SelectItem key={d.id} value={d.id}>
                                {d.code} · {d.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-shift">Default Shift</Label>
                    <Controller
                      control={form.control}
                      name="defaultShiftId"
                      render={({ field }) => (
                        <Select
                          value={field.value || 'none'}
                          onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                        >
                          <SelectTrigger id="hr-shift">
                            <SelectValue placeholder="Select shift" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unassigned</SelectItem>
                            {(lookups?.shifts ?? []).map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.code} · {s.name} ({s.startTime}–{s.endTime})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-manager">Reporting Manager</Label>
                    <Controller
                      control={form.control}
                      name="reportingManagerEmployeeId"
                      render={({ field }) => (
                        <Select
                          value={field.value || 'none'}
                          onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                        >
                          <SelectTrigger id="hr-manager">
                            <SelectValue placeholder="Select reporting manager" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">No Manager</SelectItem>
                            {managerChoices.map((m) => (
                              <SelectItem key={m.id} value={m.id}>
                                {m.employeeCode} · {m.fullName}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>

                  {canManage && (
                    <div className="space-y-1.5">
                      <Label htmlFor="hr-linked-user">Linked ERP Login Account</Label>
                      <Controller
                        control={form.control}
                        name="userId"
                        render={({ field }) => (
                          <Select
                            value={field.value || 'none'}
                            onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                          >
                            <SelectTrigger id="hr-linked-user">
                              <SelectValue placeholder="No ERP login (field staff)" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">No ERP Login (Unlinked)</SelectItem>
                              {linkableUsers.map((u) => (
                                <SelectItem key={u.id} value={u.id}>
                                  {u.name} ({u.email})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-work-email">Work Email</Label>
                    <Input
                      id="hr-work-email"
                      type="email"
                      placeholder="name@company.com"
                      {...form.register('workEmail')}
                    />
                    {form.formState.errors.workEmail && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.workEmail.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="hr-phone">Phone</Label>
                    <Input
                      id="hr-phone"
                      placeholder="9825012345"
                      {...form.register('phone')}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="hr-notes">Internal HR Notes</Label>
                  <Textarea
                    id="hr-notes"
                    rows={3}
                    placeholder="Optional internal HR remarks"
                    {...form.register('notes')}
                  />
                </div>
              </TabsContent>

              <TabsContent value="personal" className="space-y-4 mt-0">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="hr-personal-email">Personal Email</Label>
                    <Input
                      id="hr-personal-email"
                      type="email"
                      disabled={!canWriteSensitive}
                      {...form.register('personalEmail')}
                    />
                    {form.formState.errors.personalEmail && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.personalEmail.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hr-alt-phone">Alternate Phone</Label>
                    <Input
                      id="hr-alt-phone"
                      disabled={!canWriteSensitive}
                      {...form.register('alternatePhone')}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hr-dob">Date of Birth</Label>
                    <Input
                      id="hr-dob"
                      type="date"
                      disabled={!canWriteSensitive}
                      {...form.register('dateOfBirth')}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hr-gender">Gender</Label>
                    <Controller
                      control={form.control}
                      name="gender"
                      render={({ field }) => (
                        <Select
                          disabled={!canWriteSensitive}
                          value={field.value || 'none'}
                          onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                        >
                          <SelectTrigger id="hr-gender">
                            <SelectValue placeholder="Select gender" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Unspecified</SelectItem>
                            <SelectItem value="male">Male</SelectItem>
                            <SelectItem value="female">Female</SelectItem>
                            <SelectItem value="other">Other</SelectItem>
                            <SelectItem value="prefer_not_to_say">Prefer not to say</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hr-emerg-name">Emergency Contact Name</Label>
                    <Input
                      id="hr-emerg-name"
                      disabled={!canWriteSensitive}
                      {...form.register('emergencyContactName')}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hr-emerg-phone">Emergency Contact Phone</Label>
                    <Input
                      id="hr-emerg-phone"
                      disabled={!canWriteSensitive}
                      {...form.register('emergencyContactPhone')}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hr-emerg-rel">Emergency Contact Relation</Label>
                    <Input
                      id="hr-emerg-rel"
                      placeholder="e.g. Spouse, Parent"
                      disabled={!canWriteSensitive}
                      {...form.register('emergencyContactRelation')}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="hr-curr-addr">Current Address</Label>
                  <Textarea
                    id="hr-curr-addr"
                    rows={2}
                    disabled={!canWriteSensitive}
                    {...form.register('currentAddress')}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="hr-perm-addr">Permanent Address</Label>
                  <Textarea
                    id="hr-perm-addr"
                    rows={2}
                    disabled={!canWriteSensitive}
                    {...form.register('permanentAddress')}
                  />
                </div>
              </TabsContent>

              {canWriteSensitive && (
                <>
                  <TabsContent value="statutory" className="space-y-4 mt-0">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-pan">PAN</Label>
                        <Input
                          id="hr-pan"
                          placeholder="ABCDE1234F"
                          className="uppercase font-mono"
                          {...form.register('pan')}
                        />
                        {form.formState.errors.pan && (
                          <p className="text-xs text-destructive">
                            {form.formState.errors.pan.message}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-aadhaar">Aadhaar Last 4 Digits</Label>
                        <Input
                          id="hr-aadhaar"
                          placeholder="4321"
                          maxLength={12}
                          className="font-mono"
                          {...form.register('aadhaarLast4')}
                        />
                        {form.formState.errors.aadhaarLast4 && (
                          <p className="text-xs text-destructive">
                            {form.formState.errors.aadhaarLast4.message}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-pf-uan">PF UAN</Label>
                        <Input
                          id="hr-pf-uan"
                          placeholder="100123456789"
                          className="font-mono"
                          {...form.register('pfUan')}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-esic">ESIC Number</Label>
                        <Input
                          id="hr-esic"
                          placeholder="ESIC registration number"
                          className="font-mono"
                          {...form.register('esicNumber')}
                        />
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="bank" className="space-y-4 mt-0">
                    {isEdit && (
                      <Alert>
                        <ShieldAlert className="size-4" />
                        <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <p className="font-medium">
                              Leave blank to keep existing bank details
                            </p>
                            {employee?.hasBankDetails ? (
                              <p className="text-muted-foreground">
                                Active masked account:{' '}
                                <span className="font-mono font-medium text-foreground">
                                  {employee.bankAccountNumberMasked || 'On file'}
                                </span>{' '}
                                ({employee.bankName || 'Bank'} · {employee.bankIfscCode || '—'})
                              </p>
                            ) : (
                              <p className="text-muted-foreground">
                                No bank details currently stored.
                              </p>
                            )}
                          </div>
                          {employee?.hasBankDetails && (
                            <Button
                              type="button"
                              size="sm"
                              variant={clearBankDetails ? 'destructive' : 'outline'}
                              onClick={() => {
                                setClearBankDetails((prev) => !prev);
                                if (!clearBankDetails) {
                                  form.setValue('bankAccountHolderName', '');
                                  form.setValue('bankName', '');
                                  form.setValue('bankBranch', '');
                                  form.setValue('bankAccountNumber', '');
                                  form.setValue('bankIfscCode', '');
                                  form.setValue('upiId', '');
                                }
                              }}
                            >
                              <Trash2 className="mr-1.5 size-3.5" />
                              {clearBankDetails ? 'Will clear bank details' : 'Clear bank details'}
                            </Button>
                          )}
                        </AlertDescription>
                      </Alert>
                    )}

                    {clearBankDetails && (
                      <Badge variant="destructive" className="text-xs">
                        All existing salary bank details will be cleared on save.
                      </Badge>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-bank-holder">Account Holder Name</Label>
                        <Input
                          id="hr-bank-holder"
                          disabled={clearBankDetails}
                          placeholder={isEdit ? 'Leave blank to keep existing' : 'Account holder'}
                          {...form.register('bankAccountHolderName')}
                        />
                        {form.formState.errors.bankAccountHolderName && (
                          <p className="text-xs text-destructive">
                            {form.formState.errors.bankAccountHolderName.message}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-bank-name">Bank Name</Label>
                        <Input
                          id="hr-bank-name"
                          disabled={clearBankDetails}
                          placeholder={isEdit ? 'Leave blank to keep existing' : 'State Bank of India'}
                          {...form.register('bankName')}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-bank-branch">Bank Branch</Label>
                        <Input
                          id="hr-bank-branch"
                          disabled={clearBankDetails}
                          placeholder={isEdit ? 'Leave blank to keep existing' : 'Branch'}
                          {...form.register('bankBranch')}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-bank-acct">Account Number</Label>
                        <Input
                          id="hr-bank-acct"
                          disabled={clearBankDetails}
                          className="font-mono"
                          placeholder={
                            isEdit ? 'Leave blank to keep existing' : 'Enter full account number'
                          }
                          {...form.register('bankAccountNumber')}
                        />
                        {form.formState.errors.bankAccountNumber && (
                          <p className="text-xs text-destructive">
                            {form.formState.errors.bankAccountNumber.message}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-bank-ifsc">IFSC Code</Label>
                        <Input
                          id="hr-bank-ifsc"
                          disabled={clearBankDetails}
                          className="uppercase font-mono"
                          placeholder={isEdit ? 'Leave blank to keep existing' : 'SBIN0001234'}
                          {...form.register('bankIfscCode')}
                        />
                        {form.formState.errors.bankIfscCode && (
                          <p className="text-xs text-destructive">
                            {form.formState.errors.bankIfscCode.message}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="hr-bank-upi">UPI ID</Label>
                        <Input
                          id="hr-bank-upi"
                          disabled={clearBankDetails}
                          placeholder={isEdit ? 'Leave blank to keep existing' : 'name@upi'}
                          {...form.register('upiId')}
                        />
                      </div>
                    </div>
                  </TabsContent>
                </>
              )}
            </div>
          </Tabs>

          <SheetFooter className="px-6 py-3 border-t bg-card shrink-0 flex flex-row items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Employee'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
