import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRight, Banknote, Plus } from 'lucide-react';
import { currentUserQuery } from '@/api/auth';
import { getApiErrorMessage } from '@/api/client';
import {
  formatInrMoney,
  generatePayrollRun,
  hrPayrollRunsQuery,
  PAYROLL_STATUS_META,
  type HrPayrollRunStatus,
} from '@/api/hrPayroll';
import { DataExchangeToolbar } from '@/components/data-exchange/DataExchangeToolbar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

const NOW = new Date();
const DEFAULT_YEAR = NOW.getMonth() === 0 ? NOW.getFullYear() - 1 : NOW.getFullYear();
const DEFAULT_MONTH = NOW.getMonth() === 0 ? 12 : NOW.getMonth();

export function PayrollRunsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const userQuery = useQuery(currentUserQuery);
  const perms = userQuery.data?.permissions ?? [];
  const canPrepare = perms.includes('system.access.all') || perms.includes('hr.payroll.prepare');

  const [yearFilter, setYearFilter] = useState<string>(String(NOW.getFullYear()));
  const [statusFilter, setStatusFilter] = useState<HrPayrollRunStatus | ''>('');
  const parsedYear = /^\d{4}$/.test(yearFilter) ? Number(yearFilter) : undefined;

  const runsQuery = useQuery(hrPayrollRunsQuery({ year: parsedYear, status: statusFilter }));

  const [genOpen, setGenOpen] = useState(false);
  const [genYear, setGenYear] = useState(DEFAULT_YEAR);
  const [genMonth, setGenMonth] = useState(DEFAULT_MONTH);

  const generateMutation = useMutation({
    mutationFn: () =>
      generatePayrollRun({ year: genYear, month: genMonth, runType: 'regular' }),
    onSuccess: (detail) => {
      toast.success(`Draft payroll run ${detail.run.runNumber} generated.`);
      setGenOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr', 'payroll', 'runs'] });
      navigate(`/hr/payroll/${detail.run.id}`);
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const runs = runsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Banknote className="size-6 text-primary" />
            Payroll Runs
          </h1>
          <p className="text-sm text-muted-foreground">
            Prepare monthly payroll from locked HR attendance, approve recoveries, export NEFT &amp; Tally vouchers, and issue payslips.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DataExchangeToolbar
            module="hr-payroll-register"
            currentFilters={{ year: parsedYear ?? NOW.getFullYear(), status: statusFilter || undefined }}
          />
          {canPrepare && (
            <Button onClick={() => setGenOpen(true)}>
              <Plus className="mr-1.5 size-4" />
              Generate Draft Payroll
            </Button>
          )}
        </div>
      </div>

      {runsQuery.isError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load payroll runs</AlertTitle>
          <AlertDescription>{getApiErrorMessage(runsQuery.error)}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Payroll Cycles</CardTitle>
            <CardDescription>{runs.length} payroll run(s)</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="number"
              min={2020}
              max={2100}
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="w-24"
              aria-label="Filter year"
            />
            <Select
              value={statusFilter || 'all'}
              onValueChange={(v) => setStatusFilter(v === 'all' ? '' : (v as HrPayrollRunStatus))}
            >
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="submitted">Pending Approval</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {runsQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : runs.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No payroll runs found. Lock completed attendance in HR Attendance Muster first, then generate a draft payroll run.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Run #</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Employees</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">Advance Recovery</TableHead>
                    <TableHead className="text-right">Net Pay</TableHead>
                    <TableHead className="text-right">Workspace</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((run) => {
                    const meta = PAYROLL_STATUS_META[run.status];
                    return (
                      <TableRow key={run.id}>
                        <TableCell className="font-mono text-xs font-semibold">
                          {run.runNumber}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{run.yearMonth}</TableCell>
                        <TableCell className="text-xs capitalize">
                          {run.runType.replace('_', '-')}
                        </TableCell>
                        <TableCell>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {run.employeeCount}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {formatInrMoney(run.totalGrossEarnings)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {formatInrMoney(run.totalAdvanceRecoveries)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm font-semibold">
                          {formatInrMoney(run.totalNetPay)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button asChild size="sm" variant="default">
                            <Link to={`/hr/payroll/${run.id}`}>
                              Open
                              <ArrowRight className="ml-1 size-3.5" />
                            </Link>
                          </Button>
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

      <Dialog open={genOpen} onOpenChange={setGenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Generate Draft Payroll Run</DialogTitle>
            <DialogDescription>
              Requires locked monthly attendance for the selected period (`409` if still open).
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-3 py-2">
            <div>
              <Label>Year</Label>
              <Input
                type="number"
                min={2020}
                max={2100}
                value={genYear}
                onChange={(e) => setGenYear(Number(e.target.value))}
              />
            </div>
            <div>
              <Label>Month</Label>
              <Input
                type="number"
                min={1}
                max={12}
                value={genMonth}
                onChange={(e) => setGenMonth(Number(e.target.value))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGenOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => generateMutation.mutate()} disabled={generateMutation.isPending}>
              Generate Draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
