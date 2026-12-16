import { useMemo } from 'react';
import { X } from 'lucide-react';
import type { UploadPolicyKey } from '@/api/platform';
import { FileDropzone, type FileDropzoneProps } from '@/components/FileDropzone';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useUploadPolicy } from '@/hooks/useFileUpload';

export type UploadDropzoneProps = Omit<
  FileDropzoneProps,
  | 'allowedMimeTypes'
  | 'allowedExtensions'
  | 'accept'
  | 'maxFileBytes'
  | 'maxFileBytesByExtension'
  | 'maxFiles'
> & {
  policyKey?: UploadPolicyKey;
  accept?: string;
  allowedMimeTypes?: ReadonlySet<string>;
  allowedExtensions?: ReadonlySet<string>;
  maxFileBytes?: number;
  maxFileBytesByExtension?: Record<string, number>;
  maxFiles?: number;
  progress?: number;
  serverError?: string | null;
  onAbort?: () => void;
};

/**
 * Policy-aware upload dropzone built on `FileDropzone` and `client/src/components/ui` primitives.
 * Automatically inherits accept extensions, MIME constraints, file counts, and max byte limits
 * from `GET /api/v1/uploads/policy` when `policyKey` is set.
 */
export function UploadDropzone({
  policyKey,
  accept,
  allowedMimeTypes,
  allowedExtensions,
  maxFileBytes,
  maxFileBytesByExtension,
  maxFiles,
  progress,
  serverError,
  onAbort,
  uploading = false,
  ...rest
}: UploadDropzoneProps) {
  const policy = useUploadPolicy(policyKey);

  const policyMimeSet = useMemo(
    () => (policy ? new Set(policy.allowedMimeTypes) : undefined),
    [policy],
  );
  const policyExtSet = useMemo(
    () => (policy ? new Set(policy.allowedExtensions) : undefined),
    [policy],
  );

  return (
    <div className="space-y-2">
      <FileDropzone
        accept={accept ?? policy?.accept}
        allowedMimeTypes={allowedMimeTypes ?? policyMimeSet}
        allowedExtensions={allowedExtensions ?? policyExtSet}
        maxFileBytes={maxFileBytes ?? policy?.maxFileBytes}
        maxFileBytesByExtension={maxFileBytesByExtension ?? policy?.maxFileBytesByExtension}
        maxFiles={maxFiles ?? policy?.maxFiles}
        uploading={uploading}
        {...rest}
      />

      {uploading && typeof progress === 'number' && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-all duration-150"
              style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
            />
          </div>
          <span className="tabular-nums w-9 text-right">{progress}%</span>
          {onAbort && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-6"
              aria-label="Cancel upload"
              onClick={onAbort}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      )}

      {serverError && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{serverError}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
