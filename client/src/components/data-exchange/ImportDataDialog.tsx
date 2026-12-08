import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  LoaderCircle,
  RotateCcw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  commitDataExchangeImport,
  DATA_EXCHANGE_MODULE_META,
  downloadDataExchangeErrorReport,
  downloadDataExchangeTemplate,
  dryRunDataExchangeImport,
  getAdminGrantImportGate,
  getDataExchangeErrorMessage,
  invalidateDataExchangeQueries,
  type CommitResult,
  type DataExchangeModule,
  type DryRunResult,
} from '@/api/dataExchange';
import { FileDropzone } from '@/components/FileDropzone';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_XLSX_MIME = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
const ALLOWED_XLSX_EXT = new Set(['.xlsx']);

type Step = 'upload' | 'validation' | 'complete';

export function ImportDataDialog({
  open,
  onOpenChange,
  module,
  queryKeyToInvalidate,
  queryKeysToInvalidate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  module: DataExchangeModule;
  queryKeyToInvalidate?: readonly unknown[];
  queryKeysToInvalidate?: ReadonlyArray<readonly unknown[]>;
}) {
  const queryClient = useQueryClient();
  const meta = DATA_EXCHANGE_MODULE_META[module];

  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<File>();
  const [dryRunResult, setDryRunResult] = useState<DryRunResult>();
  const [commitResult, setCommitResult] = useState<CommitResult>();
  const [actionError, setActionError] = useState<string>();
  const [confirmAdminGrant, setConfirmAdminGrant] = useState(false);

  const templateMutation = useMutation({
    mutationFn: () => downloadDataExchangeTemplate(module),
    onError: async (error) => {
      toast.error(await getDataExchangeErrorMessage(error, 'Failed to download template.'));
    },
  });

  const validateMutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Choose an .xlsx workbook first.');
      return dryRunDataExchangeImport(module, file);
    },
    onSuccess: (result) => {
      setActionError(undefined);
      setConfirmAdminGrant(false);
      setDryRunResult(result);
      setStep('validation');
    },
    onError: async (error) => {
      setActionError(await getDataExchangeErrorMessage(error, 'Validation failed.'));
    },
  });

  const errorReportMutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('No file selected.');
      await downloadDataExchangeErrorReport(module, file);
    },
    onError: async (error) => {
      toast.error(await getDataExchangeErrorMessage(error, 'Failed to generate error report.'));
    },
  });

  const {
    hasErrors,
    adminGrantCount,
    adminGrantCodes,
    requiresConfirm: requiresAdminGrantConfirm,
  } = getAdminGrantImportGate(module, dryRunResult, confirmAdminGrant);

  const commitMutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('No file selected.');
      return commitDataExchangeImport(
        module,
        file,
        requiresAdminGrantConfirm ? { confirmAdminGrant: true } : undefined,
      );
    },
    onSuccess: async (result) => {
      setActionError(undefined);
      setConfirmAdminGrant(false);
      setCommitResult(result);
      setStep('complete');
      await invalidateDataExchangeQueries(
        queryClient,
        queryKeyToInvalidate,
        queryKeysToInvalidate,
      );
      toast.success(
        `Imported ${meta.label}: ${result.summary.created} created, ${result.summary.updated} updated.`,
      );
    },
    onError: async (error) => {
      setActionError(await getDataExchangeErrorMessage(error, 'Import commit failed.'));
    },
  });

  useEffect(() => {
    if (!open) {
      setStep('upload');
      setFile(undefined);
      setDryRunResult(undefined);
      setCommitResult(undefined);
      setActionError(undefined);
      setConfirmAdminGrant(false);
      validateMutation.reset();
      commitMutation.reset();
      errorReportMutation.reset();
    }
  }, [open]);

  const previewRows = dryRunResult?.preview.slice(0, 10) ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="size-5 text-primary" />
            Import {meta.label}
          </DialogTitle>
          <DialogDescription>
            {step === 'upload' &&
              'Upload a .xlsx workbook (max 5 MB, up to 500 rows). Dry-run validation runs before any data is saved.'}
            {step === 'validation' &&
              'Review server-side dry-run validation results before confirming atomic commit.'}
            {step === 'complete' && 'Import committed atomically.'}
          </DialogDescription>
        </DialogHeader>

        {actionError && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" />
            <AlertTitle>Action could not be completed</AlertTitle>
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        )}

        {step === 'upload' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3">
              <div className="text-sm text-muted-foreground">
                Start from the latest Excel template with dropdowns and column formats.
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={templateMutation.isPending}
                onClick={() => templateMutation.mutate()}
              >
                {templateMutation.isPending ? (
                  <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                ) : (
                  <Download className="mr-1.5 size-4" />
                )}
                Download Template
              </Button>
            </div>

            <div className="space-y-2">
              <Label htmlFor={`data-exchange-upload-${module}`}>Excel Workbook (.xlsx)</Label>
              <FileDropzone
                id={`data-exchange-upload-${module}`}
                label="Drag & drop your .xlsx workbook here, or browse"
                hint="Only .xlsx workbooks up to 5 MB. Data starts at Row 3."
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                allowedExtensions={ALLOWED_XLSX_EXT}
                allowedMimeTypes={ALLOWED_XLSX_MIME}
                maxFileBytes={MAX_FILE_BYTES}
                multiple={false}
                maxFiles={1}
                files={file ? [file] : []}
                onFilesChange={(nextFiles) => {
                  setActionError(undefined);
                  setConfirmAdminGrant(false);
                  setFile(nextFiles[0]);
                }}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={!file || validateMutation.isPending}
                onClick={() => validateMutation.mutate()}
              >
                {validateMutation.isPending ? (
                  <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                ) : (
                  <Upload className="mr-1.5 size-4" />
                )}
                Validate
              </Button>
            </DialogFooter>
          </div>
        )}

        {step === 'validation' && dryRunResult && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">Total: {dryRunResult.summary.totalRows}</Badge>
              <Badge variant="default">Valid: {dryRunResult.summary.validRows}</Badge>
              <Badge variant={hasErrors ? 'destructive' : 'secondary'}>
                Errors: {dryRunResult.summary.errorRows}
              </Badge>
              <Badge variant="outline">To Create: {dryRunResult.summary.toCreate}</Badge>
              <Badge variant="outline">To Update: {dryRunResult.summary.toUpdate}</Badge>
            </div>

            {hasErrors ? (
              <>
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertTitle>
                    {dryRunResult.errors.length} validation error
                    {dryRunResult.errors.length === 1 ? '' : 's'} found
                  </AlertTitle>
                  <AlertDescription>
                    Fix the highlighted issues in your workbook and re-upload. No rows were written.
                  </AlertDescription>
                </Alert>

                <div className="max-h-72 overflow-y-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-16">Row</TableHead>
                        <TableHead className="w-36">Column</TableHead>
                        <TableHead className="w-36">Value</TableHead>
                        <TableHead>Error Message</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {dryRunResult.errors.map((err, idx) => (
                        <TableRow key={`${err.rowNumber}-${err.field}-${idx}`}>
                          <TableCell className="font-mono text-xs">{err.rowNumber}</TableCell>
                          <TableCell className="text-xs font-medium">{err.column}</TableCell>
                          <TableCell className="max-w-36 truncate font-mono text-xs text-muted-foreground">
                            {err.value ?? '—'}
                          </TableCell>
                          <TableCell className="text-xs text-destructive">{err.message}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                <DialogFooter className="flex flex-wrap justify-between gap-2 sm:justify-between">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={errorReportMutation.isPending}
                      onClick={() => errorReportMutation.mutate()}
                    >
                      {errorReportMutation.isPending ? (
                        <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                      ) : (
                        <Download className="mr-1.5 size-4" />
                      )}
                      Download Error Report
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setStep('upload');
                        setDryRunResult(undefined);
                        setActionError(undefined);
                        setConfirmAdminGrant(false);
                      }}
                    >
                      <RotateCcw className="mr-1.5 size-4" />
                      Re-upload
                    </Button>
                  </div>
                  <Button type="button" disabled>
                    Confirm &amp; Import
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <>
                <Alert>
                  <CheckCircle2 className="size-4 text-emerald-600" />
                  <AlertTitle>Ready to commit</AlertTitle>
                  <AlertDescription>
                    All {dryRunResult.summary.totalRows} rows passed validation. Showing the first{' '}
                    {previewRows.length} rows below.
                  </AlertDescription>
                </Alert>

                <div className="max-h-72 overflow-y-auto rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-16">Row</TableHead>
                        <TableHead className="w-24">Action</TableHead>
                        <TableHead className="w-40">Key</TableHead>
                        <TableHead>Summary</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {previewRows.map((row) => (
                        <TableRow key={row.rowNumber}>
                          <TableCell className="font-mono text-xs">{row.rowNumber}</TableCell>
                          <TableCell>
                            <Badge variant={row.action === 'create' ? 'default' : 'secondary'}>
                              {row.action === 'create' ? 'New' : 'Update'}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-mono text-xs font-medium">{row.key}</TableCell>
                          <TableCell className="text-xs">{row.summary}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {requiresAdminGrantConfirm && (
                  <Alert variant="destructive" className="space-y-3">
                    <ShieldAlert className="size-4" />
                    <AlertTitle>Elevated privilege assignment</AlertTitle>
                    <AlertDescription className="space-y-3">
                      <p>
                        This import assigns <code>system_admin</code> privileges to{' '}
                        {adminGrantCount} employee(s).
                        {adminGrantCodes.length > 0
                          ? ` (${adminGrantCodes.join(', ')})`
                          : ''}
                      </p>
                      <div className="flex items-center gap-2.5 pt-1 text-foreground">
                        <Checkbox
                          id="confirm-admin-grant-checkbox"
                          checked={confirmAdminGrant}
                          disabled={commitMutation.isPending}
                          onCheckedChange={(checked) => setConfirmAdminGrant(checked === true)}
                        />
                        <Label
                          htmlFor="confirm-admin-grant-checkbox"
                          className="cursor-pointer text-xs font-medium"
                        >
                          I confirm granting <code>system_admin</code> access to these employee
                          record(s).
                        </Label>
                      </div>
                    </AlertDescription>
                  </Alert>
                )}

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={commitMutation.isPending}
                    onClick={() => {
                      setStep('upload');
                      setDryRunResult(undefined);
                      setActionError(undefined);
                      setConfirmAdminGrant(false);
                    }}
                  >
                    Back
                  </Button>
                  <Button
                    type="button"
                    disabled={
                      commitMutation.isPending ||
                      (requiresAdminGrantConfirm && !confirmAdminGrant)
                    }
                    onClick={() => commitMutation.mutate()}
                  >
                    {commitMutation.isPending && (
                      <LoaderCircle className="mr-1.5 size-4 animate-spin" />
                    )}
                    Confirm &amp; Import
                  </Button>
                </DialogFooter>
              </>
            )}
          </div>
        )}

        {step === 'complete' && commitResult && (
          <div className="space-y-4">
            <Alert>
              <CheckCircle2 className="size-4 text-emerald-600" />
              <AlertTitle>Import completed</AlertTitle>
              <AlertDescription>
                Processed {commitResult.summary.totalRows} rows atomically:{' '}
                <strong>{commitResult.summary.created}</strong> created and{' '}
                <strong>{commitResult.summary.updated}</strong> updated.
              </AlertDescription>
            </Alert>

            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
