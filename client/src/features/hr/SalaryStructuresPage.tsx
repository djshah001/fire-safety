import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Ban, IndianRupee, Pencil, Plus, Search } from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import { hrEmployeesQuery } from '@/api/hr';
import {
  createSalaryStructure,
  deactivateSalaryStructure,
  formatInrMoney,
  hrSalaryStructuresQuery,
  updateSalaryStructure,
  type HrSalaryPayoutMode,
  type HrSalaryStructureDto,
} from '@/api/hrPayroll';
import { DataExchangeToolbar } from '@/components/data-exchange/DataExchangeToolbar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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

function currentMonthFirstDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

export function SalaryStructuresPage() {
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const perms = userQuery.data?.permissions ?? [];
  const canPrepare = perms.includes('system.access.all') || perms.includes('hr.payroll.prepare');

  const [search, setSearch] = useState('');
  const [activeOnly, setActiveOnly] = useState(true);
  const structuresQuery = useQuery(hrSalaryStructuresQuery({ search, activeOnly }));
  const employeesQuery = useQuery(hrEmployeesQuery({ page: 1, pageSize: 100 }));

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<HrSalaryStructureDto | null>(null);
  const [employeeId, setEmployeeId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(currentMonthFirstDay);
  const [basicSalary, setBasicSalary] = useState('15000.00');
  const [dearnessAllowance, setDearnessAllowance] = useState('0.00');
  const [hra, setHra] = useState('6000.00');
  const [conveyanceAllowance, setConveyanceAllowance] = useState('0.00');
  const [specialAllowance, setSpecialAllowance] = useState('4000.00');
  const [otherFixedAllowance, setOtherFixedAllowance] = useState('0.00');
  const [pfApplicable, setPfApplicable] = useState(false);
  const [pfCappedAtCeiling, setPfCappedAtCeiling] = useState(true);
  const [epsEligible, setEpsEligible] = useState(true);
  const [esicApplicable, setEsicApplicable] = useState(false);
  const [isDisabledEmployee, setIsDisabledEmployee] = useState(false);
  const [ptApplicable, setPtApplicable] = useState(false);
  const [defaultPayoutMode, setDefaultPayoutMode] = useState<HrSalaryPayoutMode>('bank_transfer');
  const [notes, setNotes] = useState('');

  const liveGross =
    (Number(basicSalary) || 0) +
    (Number(dearnessAllowance) || 0) +
    (Number(hra) || 0) +
    (Number(conveyanceAllowance) || 0) +
    (Number(specialAllowance) || 0) +
    (Number(otherFixedAllowance) || 0);
  const liveBasicPct =
    liveGross > 0
      ? (((Number(basicSalary) || 0) + (Number(dearnessAllowance) || 0)) / liveGross) * 100
      : 100;
  const liveBelowFifty = liveGross > 0 && liveBasicPct < 50;

  function openCreate() {
    setEditing(null);
    setEmployeeId('');
    setEffectiveFrom(currentMonthFirstDay());
    setBasicSalary('15000.00');
    setDearnessAllowance('0.00');
    setHra('6000.00');
    setConveyanceAllowance('0.00');
    setSpecialAllowance('4000.00');
    setOtherFixedAllowance('0.00');
    setPfApplicable(false);
    setPfCappedAtCeiling(true);
    setEpsEligible(true);
    setEsicApplicable(false);
    setIsDisabledEmployee(false);
    setPtApplicable(false);
    setDefaultPayoutMode('bank_transfer');
    setNotes('');
    setSheetOpen(true);
  }

  function openEdit(item: HrSalaryStructureDto) {
    setEditing(item);
    setEmployeeId(item.employeeId);
    setEffectiveFrom(item.effectiveFrom);
    setBasicSalary(item.basicSalary);
    setDearnessAllowance(item.dearnessAllowance);
    setHra(item.hra);
    setConveyanceAllowance(item.conveyanceAllowance);
    setSpecialAllowance(item.specialAllowance);
    setOtherFixedAllowance(item.otherFixedAllowance);
    setPfApplicable(item.pfApplicable);
    setPfCappedAtCeiling(item.pfCappedAtCeiling);
    setEpsEligible(item.epsEligible);
    setEsicApplicable(item.esicApplicable);
    setIsDisabledEmployee(item.isDisabledEmployee);
    setPtApplicable(item.ptApplicable);
    setDefaultPayoutMode(item.defaultPayoutMode);
    setNotes(item.notes ?? '');
    setSheetOpen(true);
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      if (editing) {
        return updateSalaryStructure(editing.id, {
          effectiveFrom,
          basicSalary,
          dearnessAllowance,
          hra,
          conveyanceAllowance,
          specialAllowance,
          otherFixedAllowance,
          pfApplicable,
          pfCappedAtCeiling,
          epsEligible,
          esicApplicable,
          isDisabledEmployee,
          ptApplicable,
          defaultPayoutMode,
          notes: notes.trim() || null,
          expectedVersion: editing.rowVersion,
        });
      }
      return createSalaryStructure({
        employeeId,
        effectiveFrom,
        basicSalary,
        dearnessAllowance,
        hra,
        conveyanceAllowance,
        specialAllowance,
        otherFixedAllowance,
        pfApplicable,
        pfCappedAtCeiling,
        epsEligible,
        esicApplicable,
        isDisabledEmployee,
        ptApplicable,
        defaultPayoutMode,
        notes: notes.trim() || null,
      });
    },
    onSuccess: (saved) => {
      toast.success(
        saved.basicBelowFiftyPercent
          ? 'Salary structure saved (Warning: Basic + DA < 50% of gross).'
          : 'Salary structure saved.',
      );
      setSheetOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'payroll', 'salary-structures'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deactivateMutation = useMutation({
    mutationFn: (item: HrSalaryStructureDto) =>
      deactivateSalaryStructure(item.id, { expectedVersion: item.rowVersion }),
    onSuccess: () => {
      toast.success('Salary structure deactivated.');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'payroll', 'salary-structures'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const items = structuresQuery.data?.items ?? [];
  const lastPaidEnd = structuresQuery.data?.lastApprovedOrPaidMonthEnd ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <IndianRupee className="size-6 text-primary" />
            Salary Structures
          </h1>
          <p className="text-sm text-muted-foreground">
            Effective-dated employee compensation versions (effective from 1st of month only).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataExchangeToolbar
            module="hr-salary-structures"
            currentFilters={{ activeOnly, search }}
            queryKeysToInvalidate={[['hr', 'payroll', 'salary-structures']]}
          />
          {canPrepare && (
            <Button onClick={openCreate}>
              <Plus className="mr-1.5 size-4" />
              New Salary Structure
            </Button>
          )}
        </div>
      </div>

      {lastPaidEnd && (
        <Alert>
          <AlertTitle>Paid Period Guardrail</AlertTitle>
          <AlertDescription>
            Structures effective on or before {lastPaidEnd} are locked by approved/paid payroll runs. Create a new revision effective on the 1st of an open month.
          </AlertDescription>
        </Alert>
      )}

      {structuresQuery.isError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load salary structures</AlertTitle>
          <AlertDescription>{getApiErrorMessage(structuresQuery.error)}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Compensation Directory</CardTitle>
            <CardDescription>{items.length} record(s) matched</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-medium">
              <Checkbox
                checked={activeOnly}
                onCheckedChange={(v) => setActiveOnly(Boolean(v))}
              />
              Active only
            </label>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search employee code / name..."
                className="w-60 pl-8"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {structuresQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No salary structures found.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Effective From</TableHead>
                    <TableHead className="text-right">Basic + DA</TableHead>
                    <TableHead className="text-right">Monthly Gross</TableHead>
                    <TableHead>Statutory Flags</TableHead>
                    <TableHead>Compliance</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => {
                    const isLockedByPeriod =
                      Boolean(lastPaidEnd) && item.effectiveFrom <= (lastPaidEnd ?? '');
                    return (
                      <TableRow key={item.id}>
                        <TableCell>
                          <div className="font-mono text-xs font-semibold">{item.employeeCode}</div>
                          <div className="text-sm font-medium">{item.employeeName}</div>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{item.effectiveFrom}</TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {formatInrMoney(Number(item.basicSalary) + Number(item.dearnessAllowance))}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm font-semibold">
                          {formatInrMoney(item.monthlyGross)}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {item.pfApplicable && <Badge variant="secondary">PF</Badge>}
                            {item.esicApplicable && <Badge variant="secondary">ESIC</Badge>}
                            {item.ptApplicable && <Badge variant="secondary">PT</Badge>}
                            <Badge variant="outline">
                              {item.defaultPayoutMode === 'bank_transfer' ? 'NEFT' : 'Cheque/Cash'}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell>
                          {item.basicBelowFiftyPercent ? (
                            <Badge variant="destructive" className="gap-1 text-[10px]">
                              <AlertTriangle className="size-3" />
                              Basic &lt; 50%
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">
                              50% OK
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {canPrepare && item.isActive && !isLockedByPeriod && (
                            <div className="flex justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openEdit(item)}
                              >
                                <Pencil className="mr-1 size-3.5" />
                                Edit
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => deactivateMutation.mutate(item)}
                                disabled={deactivateMutation.isPending}
                              >
                                <Ban className="size-3.5 text-destructive" />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {editing ? `Edit Salary · ${editing.employeeCode}` : 'New Salary Structure'}
            </SheetTitle>
            <SheetDescription>
              Effective date must be the 1st of a month (YYYY-MM-01) and after paid payroll periods.
            </SheetDescription>
          </SheetHeader>

          <div className="mt-4 space-y-4">
            {!editing && (
              <div>
                <Label>Employee</Label>
                <Select value={employeeId} onValueChange={setEmployeeId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select employee..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(employeesQuery.data?.items ?? []).map((emp) => (
                      <SelectItem key={emp.id} value={emp.id}>
                        {emp.employeeCode} · {emp.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Effective From (YYYY-MM-01)</Label>
                <Input
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                />
              </div>
              <div>
                <Label>Default Payout Mode</Label>
                <Select
                  value={defaultPayoutMode}
                  onValueChange={(v) => setDefaultPayoutMode(v as HrSalaryPayoutMode)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bank_transfer">Bank Transfer (NEFT)</SelectItem>
                    <SelectItem value="cheque_cash">Cheque / Cash</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Basic Salary</Label>
                <Input value={basicSalary} onChange={(e) => setBasicSalary(e.target.value)} />
              </div>
              <div>
                <Label>Dearness Allowance (DA)</Label>
                <Input value={dearnessAllowance} onChange={(e) => setDearnessAllowance(e.target.value)} />
              </div>
              <div>
                <Label>HRA</Label>
                <Input value={hra} onChange={(e) => setHra(e.target.value)} />
              </div>
              <div>
                <Label>Conveyance Allowance</Label>
                <Input value={conveyanceAllowance} onChange={(e) => setConveyanceAllowance(e.target.value)} />
              </div>
              <div>
                <Label>Special Allowance</Label>
                <Input value={specialAllowance} onChange={(e) => setSpecialAllowance(e.target.value)} />
              </div>
              <div>
                <Label>Other Fixed Allowance</Label>
                <Input value={otherFixedAllowance} onChange={(e) => setOtherFixedAllowance(e.target.value)} />
              </div>
            </div>

            <div className="rounded-md border p-3 bg-muted/40 flex items-center justify-between">
              <div>
                <div className="text-xs text-muted-foreground">Live Monthly Gross</div>
                <div className="font-mono text-lg font-bold">{formatInrMoney(liveGross)}</div>
              </div>
              {liveBelowFifty ? (
                <Badge variant="destructive" className="gap-1">
                  <AlertTriangle className="size-3.5" />
                  Basic + DA {liveBasicPct.toFixed(1)}% (&lt; 50%)
                </Badge>
              ) : (
                <Badge variant="secondary">Basic + DA {liveBasicPct.toFixed(1)}%</Badge>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <label className="flex items-center gap-2 text-xs font-medium">
                <Checkbox checked={pfApplicable} onCheckedChange={(v) => setPfApplicable(Boolean(v))} />
                PF Applicable
              </label>
              <label className="flex items-center gap-2 text-xs font-medium">
                <Checkbox checked={pfCappedAtCeiling} onCheckedChange={(v) => setPfCappedAtCeiling(Boolean(v))} />
                Cap PF at Ceiling
              </label>
              <label className="flex items-center gap-2 text-xs font-medium">
                <Checkbox checked={epsEligible} onCheckedChange={(v) => setEpsEligible(Boolean(v))} />
                EPS Eligible
              </label>
              <label className="flex items-center gap-2 text-xs font-medium">
                <Checkbox checked={esicApplicable} onCheckedChange={(v) => setEsicApplicable(Boolean(v))} />
                ESIC Applicable
              </label>
              <label className="flex items-center gap-2 text-xs font-medium">
                <Checkbox checked={isDisabledEmployee} onCheckedChange={(v) => setIsDisabledEmployee(Boolean(v))} />
                Disabled Employee ESIC Ceiling
              </label>
              <label className="flex items-center gap-2 text-xs font-medium">
                <Checkbox checked={ptApplicable} onCheckedChange={(v) => setPtApplicable(Boolean(v))} />
                PT Applicable
              </label>
            </div>

            <div>
              <Label>Notes</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
          </div>

          <SheetFooter className="mt-6">
            <Button variant="outline" onClick={() => setSheetOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || (!editing && !employeeId) || liveGross <= 0}
            >
              Save Salary Structure
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
