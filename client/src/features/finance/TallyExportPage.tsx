import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  generateTallyExport,
  tallyExportDownloadUrl,
  tallyExportsQuery,
  type TallyExportFormat,
} from '@/api/finance';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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

export function TallyExportPage() {
  const queryClient = useQueryClient();
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [format, setFormat] = useState<TallyExportFormat>('xlsx');

  const historyQuery = useQuery(tallyExportsQuery({ page: 1, pageSize: 50 }));

  const exportMutation = useMutation({
    mutationFn: () => generateTallyExport({ dateFrom, dateTo, format }),
    onSuccess: (run) => {
      toast.success(`Export ${run.exportNumber} generated`);
      queryClient.invalidateQueries({ queryKey: ['finance', 'exports', 'tally'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to generate Tally export')),
  });

  return (
    <main className="mx-auto w-full max-w-[1800px] space-y-5 p-4 sm:p-6 lg:p-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Tally Export Bridge</h1>
        <p className="text-xs text-muted-foreground">
          Generate audited, formula-safe accounting packages for Tally containing Customer Invoices,
          Credit Notes, Verified Receipts (Cash vs. Non-Cash/Bank), Vendor Bills, and Payments.
        </p>
      </div>

      <Alert className="border-amber-500/30 bg-amber-500/5">
        <AlertTitle className="text-xs font-semibold">
          Tally Authoritative Ledger Policy
        </AlertTitle>
        <AlertDescription className="text-xs">
          Tally remains the statutory general ledger. Every export preserves full commercial totals,
          explicitly distinguishes Cash-in-Hand vs. Non-Cash Bank receipts, and records a SHA-256
          checksum audit trail.
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle className="text-base font-semibold">Generate Export Batch</CardTitle>
          <CardDescription className="text-xs">
            Select inclusive accounting period and target format.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-4 sm:items-end">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">From Date</Label>
              <Input
                type="date"
                className="h-9 font-mono text-xs"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">To Date</Label>
              <Input
                type="date"
                className="h-9 font-mono text-xs"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Format</Label>
              <Select
                value={format}
                onValueChange={(v) => setFormat(v as TallyExportFormat)}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="xlsx">Excel Workbook (.xlsx)</SelectItem>
                  <SelectItem value="csv">Flat CSV (.csv)</SelectItem>
                  <SelectItem value="tally_xml">Tally Voucher XML (.xml)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button
              size="sm"
              className="h-9 text-xs"
              disabled={!dateFrom || !dateTo || dateTo < dateFrom || exportMutation.isPending}
              onClick={() => exportMutation.mutate()}
            >
              {exportMutation.isPending ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="mr-1.5 size-3.5" />
              )}
              {exportMutation.isPending ? 'Generating...' : 'Generate Export'}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-semibold">Export Audit History</CardTitle>
          <CardDescription className="text-xs">
            Immutable record of generated accounting packages.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {historyQuery.isError && (
            <Alert variant="destructive" className="m-4">
              <AlertDescription className="text-xs">
                {getApiErrorMessage(historyQuery.error, 'Could not load export history.')}
              </AlertDescription>
            </Alert>
          )}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="text-xs">Export #</TableHead>
                  <TableHead className="text-xs">Period</TableHead>
                  <TableHead className="text-xs">Format</TableHead>
                  <TableHead className="text-xs">Included Counts</TableHead>
                  <TableHead className="text-xs">Generated By</TableHead>
                  <TableHead className="text-right text-xs">Download</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(historyQuery.data?.items ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-10 text-center text-xs text-muted-foreground">
                      No Tally export runs generated yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  (historyQuery.data?.items ?? []).map((run) => (
                    <TableRow key={run.id} className="transition-colors duration-150">
                      <TableCell className="py-2.5 font-mono text-xs font-semibold">
                        <div>{run.exportNumber}</div>
                        <div className="text-[10px] font-normal text-muted-foreground">
                          SHA-256: {run.fileChecksumSha256.slice(0, 12)}…
                        </div>
                      </TableCell>
                      <TableCell className="py-2.5 font-mono text-xs tabular-nums">
                        {run.dateFrom} → {run.dateTo}
                      </TableCell>
                      <TableCell className="py-2.5">
                        <Badge variant="outline" className="font-mono text-[11px] uppercase">
                          {run.exportFormat === 'tally_xml' ? 'XML' : run.exportFormat}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-2.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                        Inv {run.recordCountsJson.invoices} · CN {run.recordCountsJson.creditNotes} ·
                        Rcp {run.recordCountsJson.cashReceipts}C/
                        {run.recordCountsJson.nonCashReceipts}NC · Bills{' '}
                        {run.recordCountsJson.vendorBills} · Pay{' '}
                        {run.recordCountsJson.vendorPayments}
                      </TableCell>
                      <TableCell className="py-2.5 text-xs">{run.generatedByName}</TableCell>
                      <TableCell className="py-2.5 text-right">
                        <Button asChild size="sm" variant="outline" className="h-8 text-xs">
                          <a href={tallyExportDownloadUrl(run.id)}>
                            <Download className="mr-1.5 size-3.5" />
                            Download
                          </a>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
