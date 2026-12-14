import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Eye, FileText, History, Wallet } from 'lucide-react';
import { getApiErrorMessage } from '@/api/client';
import {
  ADVANCE_STATUS_META,
  formatInrMoney,
  hrAdvanceLedgerQuery,
  hrMyAdvancesQuery,
  hrMyPayslipsQuery,
  myPayslipDownloadUrl,
  type HrEmployeeAdvanceDto,
  type HrMyPayslipDto,
} from '@/api/hrPayroll';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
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
import { UploadedFilePreviewDialog } from '@/components/ImagePreview';

const CURRENT_YEAR = new Date().getFullYear();

export function MyPayslipsPage() {
  const [yearFilter, setYearFilter] = useState<string>(String(CURRENT_YEAR));
  const parsedYear = /^\d{4}$/.test(yearFilter) ? Number(yearFilter) : undefined;

  const payslipsQuery = useQuery(hrMyPayslipsQuery(parsedYear));
  const advancesQuery = useQuery(hrMyAdvancesQuery());

  const [previewSlip, setPreviewSlip] = useState<HrMyPayslipDto | null>(null);
  const [ledgerAdvance, setLedgerAdvance] = useState<HrEmployeeAdvanceDto | null>(null);
  const ledgerQuery = useQuery(hrAdvanceLedgerQuery(ledgerAdvance?.id ?? null));

  const linkedEmp = payslipsQuery.data?.linkedEmployee ?? advancesQuery.data?.linkedEmployee ?? null;
  const payslips = payslipsQuery.data?.items ?? [];
  const advances = advancesQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <FileText className="size-6 text-primary" />
            My Payslips &amp; Advances
          </h1>
          <p className="text-sm text-muted-foreground">
            {linkedEmp
              ? `${linkedEmp.employeeCode} · ${linkedEmp.fullName}`
              : 'View your paid monthly salary payslips and salary advance balances.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Input
            type="number"
            min={2020}
            max={2100}
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="w-28"
            aria-label="Filter year"
          />
        </div>
      </div>

      {payslipsQuery.isError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load payslips</AlertTitle>
          <AlertDescription>{getApiErrorMessage(payslipsQuery.error)}</AlertDescription>
        </Alert>
      )}

      {!payslipsQuery.isLoading && !linkedEmp && (
        <Alert>
          <AlertTitle>HR Profile Not Linked</AlertTitle>
          <AlertDescription>
            Your login account is not yet linked to an HR employee profile. Contact HR to view payslips and advances.
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Paid Salary Payslips</CardTitle>
          <CardDescription>
            Only finalized and paid payroll runs appear here. Bank accounts are masked for security.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {payslipsQuery.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : payslips.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No paid payslips available for {parsedYear ?? 'this selection'}.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Run #</TableHead>
                    <TableHead className="text-right">Payable Days</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">Deductions</TableHead>
                    <TableHead className="text-right">Net Pay</TableHead>
                    <TableHead>Paid Date</TableHead>
                    <TableHead className="text-right">Payslip</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payslips.map((slip) => (
                    <TableRow key={slip.lineId}>
                      <TableCell className="font-medium">{slip.yearMonth}</TableCell>
                      <TableCell className="font-mono text-xs">{slip.runNumber}</TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {slip.payableDays} / {slip.daysInMonth}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {formatInrMoney(slip.grossEarnings)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {formatInrMoney(slip.totalDeductions)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm font-semibold">
                        {formatInrMoney(slip.netPay)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {slip.paymentDate ?? '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setPreviewSlip(slip)}
                          >
                            <Eye className="mr-1 size-3.5" />
                            Preview
                          </Button>
                          <Button asChild size="sm" variant="default">
                            <a href={myPayslipDownloadUrl(slip.lineId, false)}>
                              <Download className="mr-1 size-3.5" />
                              PDF
                            </a>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Wallet className="size-4 text-primary" />
            My Salary Advances
          </CardTitle>
          <CardDescription>
            Active and settled employee advances recovered through monthly payroll EMIs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {advancesQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : advances.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No salary advances recorded on your profile.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Advance #</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Principal</TableHead>
                    <TableHead className="text-right">Monthly EMI</TableHead>
                    <TableHead className="text-right">Remaining</TableHead>
                    <TableHead>Recovery From</TableHead>
                    <TableHead className="text-right">Ledger</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {advances.map((adv) => {
                    const meta = ADVANCE_STATUS_META[adv.status];
                    return (
                      <TableRow key={adv.id}>
                        <TableCell className="font-mono text-xs font-semibold">
                          {adv.advanceNumber}
                        </TableCell>
                        <TableCell>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {formatInrMoney(adv.principalAmount)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {formatInrMoney(adv.monthlyEmiAmount)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold">
                          {formatInrMoney(adv.remainingBalance)}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{adv.recoveryStartMonth}</TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setLedgerAdvance(adv)}
                          >
                            <History className="mr-1 size-3.5" />
                            Ledger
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

      {previewSlip && (
        <UploadedFilePreviewDialog
          open
          onOpenChange={(open) => {
            if (!open) setPreviewSlip(null);
          }}
          title={`${previewSlip.yearMonth}-${previewSlip.runNumber}-Payslip.pdf`}
          description={`Salary payslip for ${previewSlip.yearMonth}`}
          src={myPayslipDownloadUrl(previewSlip.lineId, true)}
          mimeType="application/pdf"
          downloadHref={myPayslipDownloadUrl(previewSlip.lineId, false)}
        />
      )}

      <Sheet
        open={ledgerAdvance !== null}
        onOpenChange={(open) => {
          if (!open) setLedgerAdvance(null);
        }}
      >
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Advance Ledger · {ledgerAdvance?.advanceNumber}</SheetTitle>
            <SheetDescription>{ledgerAdvance?.reason}</SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-3">
            {ledgerQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : ledgerQuery.data?.entries.length === 0 ? (
              <p className="text-sm text-muted-foreground">No ledger entries posted yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Delta</TableHead>
                    <TableHead className="text-right">Balance</TableHead>
                    <TableHead>Reason</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(ledgerQuery.data?.entries ?? []).map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="text-xs font-medium capitalize">
                        {e.entryType.replace(/_/g, ' ')}
                        {e.payrollRunNumber ? (
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {e.payrollRunNumber}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {formatInrMoney(e.amountDelta)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold">
                        {formatInrMoney(e.balanceAfter)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{e.reason}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
