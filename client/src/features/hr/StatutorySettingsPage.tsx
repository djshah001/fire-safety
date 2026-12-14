import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Save, Settings2, Trash2 } from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  DEFAULT_TALLY_LEDGER_MAPPING,
  hrStatutoryConfigQuery,
  updatePtSlabs,
  updateStatutoryConfig,
  type HrOvertimeWageBasis,
  type TallyLedgerMapping,
} from '@/api/hrPayroll';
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
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

type PtSlabDraft = {
  minGross: string;
  maxGross: string;
  monthlyTax: string;
  isActive: boolean;
};

export function StatutorySettingsPage() {
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const settingsQuery = useQuery(hrStatutoryConfigQuery());

  const perms = userQuery.data?.permissions ?? [];
  const canEdit = perms.includes('system.access.all') || perms.includes('hr.payroll.prepare');

  const [epfEnabled, setEpfEnabled] = useState(false);
  const [epfWageCeiling, setEpfWageCeiling] = useState('25000.00');
  const [epsWageCeiling, setEpsWageCeiling] = useState('25000.00');
  const [epfEmployeeRate, setEpfEmployeeRate] = useState('0.1200');
  const [epfEmployerRate, setEpfEmployerRate] = useState('0.1200');
  const [epsEmployerRate, setEpsEmployerRate] = useState('0.0833');
  const [edliRate, setEdliRate] = useState('0.0050');
  const [epfAdminRate, setEpfAdminRate] = useState('0.0050');

  const [esicEnabled, setEsicEnabled] = useState(false);
  const [esicWageCeiling, setEsicWageCeiling] = useState('21000.00');
  const [esicDisabledWageCeiling, setEsicDisabledWageCeiling] = useState('25000.00');
  const [esicEmployeeRate, setEsicEmployeeRate] = useState('0.0075');
  const [esicEmployerRate, setEsicEmployerRate] = useState('0.0325');

  const [ptEnabled, setPtEnabled] = useState(false);
  const [ptStateCode, setPtStateCode] = useState('GJ');

  const [applyLateMarkPenalty, setApplyLateMarkPenalty] = useState(false);
  const [overtimeWageBasis, setOvertimeWageBasis] = useState<HrOvertimeWageBasis>('gross');
  const [overtimeRateMultiplier, setOvertimeRateMultiplier] = useState('1.00');
  const [holidayWorkMultiplier, setHolidayWorkMultiplier] = useState('0.00');
  const [weekOffWorkMultiplier, setWeekOffWorkMultiplier] = useState('0.00');
  const [tallyLedgerMapping, setTallyLedgerMapping] = useState<TallyLedgerMapping>(
    DEFAULT_TALLY_LEDGER_MAPPING,
  );

  const [slabs, setSlabs] = useState<PtSlabDraft[]>([]);

  useEffect(() => {
    const data = settingsQuery.data;
    if (!data) return;
    const c = data.config;
    setEpfEnabled(c.epfEnabled);
    setEpfWageCeiling(c.epfWageCeiling);
    setEpsWageCeiling(c.epsWageCeiling);
    setEpfEmployeeRate(c.epfEmployeeRate);
    setEpfEmployerRate(c.epfEmployerRate);
    setEpsEmployerRate(c.epsEmployerRate);
    setEdliRate(c.edliRate);
    setEpfAdminRate(c.epfAdminRate);
    setEsicEnabled(c.esicEnabled);
    setEsicWageCeiling(c.esicWageCeiling);
    setEsicDisabledWageCeiling(c.esicDisabledWageCeiling);
    setEsicEmployeeRate(c.esicEmployeeRate);
    setEsicEmployerRate(c.esicEmployerRate);
    setPtEnabled(c.ptEnabled);
    setPtStateCode(c.ptStateCode);
    setApplyLateMarkPenalty(c.applyLateMarkPenalty);
    setOvertimeWageBasis(c.overtimeWageBasis);
    setOvertimeRateMultiplier(c.overtimeRateMultiplier);
    setHolidayWorkMultiplier(c.holidayWorkMultiplier);
    setWeekOffWorkMultiplier(c.weekOffWorkMultiplier);
    setTallyLedgerMapping(c.tallyLedgerMapping ?? DEFAULT_TALLY_LEDGER_MAPPING);
    setSlabs(
      data.ptSlabs.map((s) => ({
        minGross: s.minGross,
        maxGross: s.maxGross ?? '',
        monthlyTax: s.monthlyTax,
        isActive: s.isActive,
      })),
    );
  }, [settingsQuery.data]);

  const saveConfigMutation = useMutation({
    mutationFn: () => {
      const cfg = settingsQuery.data?.config;
      if (!cfg) throw new Error('Statutory settings not loaded.');
      return updateStatutoryConfig({
        epfEnabled,
        epfWageCeiling,
        epsWageCeiling,
        epfEmployeeRate,
        epfEmployerRate,
        epsEmployerRate,
        edliRate,
        epfAdminRate,
        esicEnabled,
        esicWageCeiling,
        esicDisabledWageCeiling,
        esicEmployeeRate,
        esicEmployerRate,
        ptEnabled,
        ptStateCode,
        applyLateMarkPenalty,
        overtimeWageBasis,
        overtimeRateMultiplier,
        holidayWorkMultiplier,
        weekOffWorkMultiplier,
        tallyLedgerMapping,
        expectedVersion: cfg.rowVersion,
      });
    },
    onSuccess: () => {
      toast.success('Statutory & payroll calculation defaults updated.');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'payroll', 'statutory-config'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const saveSlabsMutation = useMutation({
    mutationFn: () =>
      updatePtSlabs(
        slabs.map((s) => ({
          minGross: s.minGross,
          maxGross: s.maxGross.trim() ? s.maxGross.trim() : null,
          monthlyTax: s.monthlyTax,
          isActive: s.isActive,
        })),
      ),
    onSuccess: () => {
      toast.success('Professional Tax slabs updated.');
      void queryClient.invalidateQueries({ queryKey: ['hr', 'payroll', 'statutory-config'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Settings2 className="size-6 text-primary" />
            Payroll Statutory &amp; PT Settings
          </h1>
          <p className="text-sm text-muted-foreground">
            Company-level EPF, ESIC, Gujarat PT slabs, late penalty, and OT/holiday multiplier settings.
          </p>
        </div>
        {settingsQuery.data?.lastApprovedOrPaidMonthEnd && (
          <Badge variant="outline">
            Paid period locked through {settingsQuery.data.lastApprovedOrPaidMonthEnd}
          </Badge>
        )}
      </div>

      <Alert>
        <AlertTitle>Editable Company Defaults</AlertTitle>
        <AlertDescription>
          Seeded values (EPF ₹25,000 ceiling, ESIC ₹21,000 ceiling, Gujarat PT ₹0/₹200, and OT multipliers) are editable defaults pending company accountant confirmation. Approved/paid runs retain an immutable snapshot.
        </AlertDescription>
      </Alert>

      {settingsQuery.isError && (
        <Alert variant="destructive">
          <AlertTitle>Failed to load settings</AlertTitle>
          <AlertDescription>{getApiErrorMessage(settingsQuery.error)}</AlertDescription>
        </Alert>
      )}

      {settingsQuery.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">EPF / EPS / EDLI Rules</CardTitle>
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <Checkbox
                      checked={epfEnabled}
                      onCheckedChange={(v) => setEpfEnabled(Boolean(v))}
                      disabled={!canEdit}
                    />
                    EPF Enabled
                  </label>
                </div>
                <CardDescription>Whole-rupee rounding on PF wages (Basic + DA + Special Allowance).</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3">
                <div>
                  <Label>EPF Ceiling (INR)</Label>
                  <Input value={epfWageCeiling} onChange={(e) => setEpfWageCeiling(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>EPS Ceiling (INR)</Label>
                  <Input value={epsWageCeiling} onChange={(e) => setEpsWageCeiling(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>Emp EPF Rate</Label>
                  <Input value={epfEmployeeRate} onChange={(e) => setEpfEmployeeRate(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>Employer EPF Total Rate</Label>
                  <Input value={epfEmployerRate} onChange={(e) => setEpfEmployerRate(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>Employer EPS Rate</Label>
                  <Input value={epsEmployerRate} onChange={(e) => setEpsEmployerRate(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>EDLI Rate</Label>
                  <Input value={edliRate} onChange={(e) => setEdliRate(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>EPF Admin Rate</Label>
                  <Input value={epfAdminRate} onChange={(e) => setEpfAdminRate(e.target.value)} disabled={!canEdit} />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">ESIC, PT &amp; Attendance Pay Multipliers</CardTitle>
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <Checkbox
                      checked={esicEnabled}
                      onCheckedChange={(v) => setEsicEnabled(Boolean(v))}
                      disabled={!canEdit}
                    />
                    ESIC Enabled
                  </label>
                </div>
                <CardDescription>ESIC rounds up (`ROUND_CEIL`) to next rupee and respects 6-month contribution lock-ins.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3">
                <div>
                  <Label>ESIC Wage Ceiling (INR)</Label>
                  <Input value={esicWageCeiling} onChange={(e) => setEsicWageCeiling(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>Disabled Employee Ceiling</Label>
                  <Input value={esicDisabledWageCeiling} onChange={(e) => setEsicDisabledWageCeiling(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>Emp ESIC Rate</Label>
                  <Input value={esicEmployeeRate} onChange={(e) => setEsicEmployeeRate(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>Employer ESIC Rate</Label>
                  <Input value={esicEmployerRate} onChange={(e) => setEsicEmployerRate(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>PT State Code</Label>
                  <Input value={ptStateCode} onChange={(e) => setPtStateCode(e.target.value)} disabled={!canEdit} />
                </div>
                <div className="flex items-end gap-4 pb-2">
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <Checkbox
                      checked={ptEnabled}
                      onCheckedChange={(v) => setPtEnabled(Boolean(v))}
                      disabled={!canEdit}
                    />
                    PT Enabled
                  </label>
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <Checkbox
                      checked={applyLateMarkPenalty}
                      onCheckedChange={(v) => setApplyLateMarkPenalty(Boolean(v))}
                      disabled={!canEdit}
                    />
                    Deduct Late Penalty
                  </label>
                </div>
                <div>
                  <Label>OT Wage Basis</Label>
                  <Select
                    value={overtimeWageBasis}
                    onValueChange={(v) => setOvertimeWageBasis(v as HrOvertimeWageBasis)}
                    disabled={!canEdit}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="gross">Monthly Gross</SelectItem>
                      <SelectItem value="basic">Basic Salary</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>OT Rate Multiplier</Label>
                  <Input value={overtimeRateMultiplier} onChange={(e) => setOvertimeRateMultiplier(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>Holiday Work Multiplier</Label>
                  <Input value={holidayWorkMultiplier} onChange={(e) => setHolidayWorkMultiplier(e.target.value)} disabled={!canEdit} />
                </div>
                <div>
                  <Label>Week-Off Work Multiplier</Label>
                  <Input value={weekOffWorkMultiplier} onChange={(e) => setWeekOffWorkMultiplier(e.target.value)} disabled={!canEdit} />
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Tally Salary Voucher Ledger Mapping</CardTitle>
              <CardDescription>
                Exact Tally ledger names used when exporting balanced Dr = Cr monthly salary vouchers.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <Label>Salary Expense Ledger</Label>
                <Input
                  value={tallyLedgerMapping.salaryExpenseLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, salaryExpenseLedger: e.target.value }))
                  }
                />
              </div>
              <div>
                <Label>Employer EPF &amp; EDLI Expense</Label>
                <Input
                  value={tallyLedgerMapping.employerEpfExpenseLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, employerEpfExpenseLedger: e.target.value }))
                  }
                />
              </div>
              <div>
                <Label>Employer ESIC Expense</Label>
                <Input
                  value={tallyLedgerMapping.employerEsicExpenseLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, employerEsicExpenseLedger: e.target.value }))
                  }
                />
              </div>
              <div>
                <Label>Net Salary Payable Ledger</Label>
                <Input
                  value={tallyLedgerMapping.netSalaryPayableLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, netSalaryPayableLedger: e.target.value }))
                  }
                />
              </div>
              <div>
                <Label>EPF &amp; EPS Payable Ledger</Label>
                <Input
                  value={tallyLedgerMapping.epfPayableLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, epfPayableLedger: e.target.value }))
                  }
                />
              </div>
              <div>
                <Label>ESIC Payable Ledger</Label>
                <Input
                  value={tallyLedgerMapping.esicPayableLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, esicPayableLedger: e.target.value }))
                  }
                />
              </div>
              <div>
                <Label>PT Payable Ledger</Label>
                <Input
                  value={tallyLedgerMapping.ptPayableLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, ptPayableLedger: e.target.value }))
                  }
                />
              </div>
              <div>
                <Label>TDS Payable Ledger</Label>
                <Input
                  value={tallyLedgerMapping.tdsPayableLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, tdsPayableLedger: e.target.value }))
                  }
                />
              </div>
              <div>
                <Label>Staff Advances Ledger</Label>
                <Input
                  value={tallyLedgerMapping.employeeAdvanceLedger}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTallyLedgerMapping((m) => ({ ...m, employeeAdvanceLedger: e.target.value }))
                  }
                />
              </div>
            </CardContent>
          </Card>

          {canEdit && (
            <div className="flex justify-end">
              <Button
                onClick={() => saveConfigMutation.mutate()}
                disabled={saveConfigMutation.isPending}
              >
                <Save className="mr-1.5 size-4" />
                Save Statutory Settings
              </Button>
            </div>
          )}

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Professional Tax (PT) Slabs</CardTitle>
                <CardDescription>
                  Monotonic non-overlapping earned-gross bands (leave Max Gross blank on the highest open-ended slab).
                </CardDescription>
              </div>
              {canEdit && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setSlabs((prev) => [
                      ...prev,
                      { minGross: '0.00', maxGross: '', monthlyTax: '0.00', isActive: true },
                    ])
                  }
                >
                  <Plus className="mr-1 size-3.5" />
                  Add Slab
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <Alert>
                <AlertTitle>Gujarat PT ₹12,000 Boundary Verification</AlertTitle>
                <AlertDescription className="text-xs">
                  Verify with the company accountant whether your exact Gujarat Professional Tax ₹12,000 cutoff is{' '}
                  <span className="font-mono font-medium">&lt;= 12000.00</span> (exempt up to ₹12,000, default) or{' '}
                  <span className="font-mono font-medium">&gt;= 12000.00</span> (taxable from ₹12,000) before enabling PT.
                </AlertDescription>
              </Alert>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Min Gross (INR)</TableHead>
                    <TableHead>Max Gross (Blank = Open)</TableHead>
                    <TableHead>Monthly PT (INR)</TableHead>
                    <TableHead>Active</TableHead>
                    {canEdit && <TableHead className="w-16" />}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {slabs.map((slab, idx) => (
                    <TableRow key={idx}>
                      <TableCell>
                        <Input
                          value={slab.minGross}
                          disabled={!canEdit}
                          onChange={(e) =>
                            setSlabs((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, minGross: e.target.value } : s)),
                            )
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          value={slab.maxGross}
                          placeholder="No upper limit"
                          disabled={!canEdit}
                          onChange={(e) =>
                            setSlabs((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, maxGross: e.target.value } : s)),
                            )
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          value={slab.monthlyTax}
                          disabled={!canEdit}
                          onChange={(e) =>
                            setSlabs((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, monthlyTax: e.target.value } : s)),
                            )
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Checkbox
                          checked={slab.isActive}
                          disabled={!canEdit}
                          onCheckedChange={(v) =>
                            setSlabs((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, isActive: Boolean(v) } : s)),
                            )
                          }
                        />
                      </TableCell>
                      {canEdit && (
                        <TableCell>
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={slabs.length <= 1}
                            onClick={() => setSlabs((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <Trash2 className="size-4 text-destructive" />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {canEdit && (
                <div className="flex justify-end">
                  <Button
                    onClick={() => saveSlabsMutation.mutate()}
                    disabled={saveSlabsMutation.isPending}
                  >
                    <Save className="mr-1.5 size-4" />
                    Save PT Slabs
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
