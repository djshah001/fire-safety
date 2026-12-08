import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, LoaderCircle, Upload } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { currentUserQuery } from '@/api/auth';
import {
  DATA_EXCHANGE_MODULE_META,
  downloadDataExchangeTemplate,
  exportDataExchange,
  getDataExchangeErrorMessage,
  type DataExchangeModule,
} from '@/api/dataExchange';
import { Button } from '@/components/ui/button';
import { useCompanyProfile } from '@/hooks/useCompanyProfile';
import { ImportDataDialog } from './ImportDataDialog';

export function DataExchangeToolbar({
  module,
  currentFilters,
  queryKeyToInvalidate,
  queryKeysToInvalidate,
}: {
  module: DataExchangeModule;
  currentFilters?: Record<string, unknown>;
  queryKeyToInvalidate?: readonly unknown[];
  queryKeysToInvalidate?: ReadonlyArray<readonly unknown[]>;
}) {
  const { data: user } = useQuery(currentUserQuery);
  const { isModuleEnabled } = useCompanyProfile(user?.id ?? null);
  const [importOpen, setImportOpen] = useState(false);

  const meta = DATA_EXCHANGE_MODULE_META[module];
  const permissions = user?.permissions ?? [];
  const isAdmin = permissions.includes('system.access.all');
  const canExport = isAdmin || permissions.includes(meta.exportPermission);
  const canImport = isAdmin || permissions.includes(meta.importPermission);

  const templateMutation = useMutation({
    mutationFn: () => downloadDataExchangeTemplate(module),
    onError: async (error) => {
      toast.error(await getDataExchangeErrorMessage(error, 'Failed to download template.'));
    },
  });

  const exportMutation = useMutation({
    mutationFn: () => exportDataExchange(module, currentFilters),
    onError: async (error) => {
      toast.error(await getDataExchangeErrorMessage(error, 'Failed to export data.'));
    },
  });

  if (
    (meta.moduleGate && !isModuleEnabled(meta.moduleGate)) ||
    (meta.requireAdmin && !isAdmin) ||
    (!canExport && !canImport)
  ) {
    return null;
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {(canExport || canImport) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={templateMutation.isPending}
            onClick={() => templateMutation.mutate()}
          >
            {templateMutation.isPending ? (
              <LoaderCircle className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="mr-1.5 size-3.5" />
            )}
            Export Template
          </Button>
        )}

        {canExport && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exportMutation.isPending}
            onClick={() => exportMutation.mutate()}
          >
            {exportMutation.isPending ? (
              <LoaderCircle className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <Download className="mr-1.5 size-3.5" />
            )}
            Export Data
          </Button>
        )}

        {canImport && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setImportOpen(true)}
          >
            <Upload className="mr-1.5 size-3.5" />
            Import Data
          </Button>
        )}
      </div>

      {canImport && (
        <ImportDataDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          module={module}
          queryKeyToInvalidate={queryKeyToInvalidate}
          queryKeysToInvalidate={queryKeysToInvalidate}
        />
      )}
    </>
  );
}
