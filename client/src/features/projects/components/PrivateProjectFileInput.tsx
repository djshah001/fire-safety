import { useRef, useState } from 'react';
import { ExternalLink, FileCheck2, Loader2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/api/client';
import {
  projectPrivateFileDownloadUrl,
  uploadProjectPrivateFile,
  type ProjectPrivateFileCategory,
} from '@/api/projects';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

export interface PrivateProjectFileInputProps {
  id?: string;
  projectId: string;
  category: ProjectPrivateFileCategory;
  label: string;
  fileId: string | null;
  legacyUrl?: string | null;
  onFileIdChange: (fileId: string | null) => void;
  disabled?: boolean;
  required?: boolean;
}

export function PrivateProjectFileInput({
  id,
  projectId,
  category,
  label,
  fileId,
  legacyUrl,
  onFileIdChange,
  disabled = false,
  required = false,
}: PrivateProjectFileInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadedName, setUploadedName] = useState<string | null>(null);

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    const extIdx = file.name.lastIndexOf('.');
    const ext = extIdx >= 0 ? file.name.slice(extIdx).toLowerCase() : '';
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      toast.error('Only PDF, JPG, PNG, or WebP files are allowed.');
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error('File exceeds the 20 MiB upload limit.');
      return;
    }

    setUploading(true);
    try {
      const saved = await uploadProjectPrivateFile(projectId, category, file);
      setUploadedName(saved.originalName);
      onFileIdChange(saved.id);
      toast.success(`Uploaded "${saved.originalName}" to private project vault.`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to upload private project file'));
    } finally {
      setUploading(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  };

  const downloadUrl = fileId ? projectPrivateFileDownloadUrl(projectId, fileId) : legacyUrl || null;

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold">
        {label}
        {required ? ' *' : ''}
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          ref={inputRef}
          type="file"
          disabled={disabled || uploading}
          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
          className="h-9 flex-1 text-xs file:mr-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs file:font-medium"
          onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
        />
        {uploading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        {!uploading && fileId && (
          <div className="flex items-center gap-1 rounded border bg-muted/40 px-2 py-1 text-xs">
            <FileCheck2 className="size-3.5 text-emerald-600" />
            <span className="max-w-[140px] truncate font-mono text-xs">
              {uploadedName ?? `File ${fileId.slice(0, 8)}`}
            </span>
            {downloadUrl && (
              <a
                href={downloadUrl}
                target="_blank"
                rel="noreferrer"
                className="ml-1 inline-flex items-center text-primary hover:underline"
                title="Download private file"
              >
                <ExternalLink className="size-3" />
              </a>
            )}
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-5 text-muted-foreground hover:text-destructive"
              onClick={() => {
                setUploadedName(null);
                onFileIdChange(null);
              }}
              aria-label="Clear selected file"
            >
              <X className="size-3" />
            </Button>
          </div>
        )}
        {!uploading && !fileId && legacyUrl && (
          <a
            href={legacyUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            <Upload className="size-3" />
            Existing evidence
          </a>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Stored in private project vault (PDF, JPG, PNG, WebP up to 20 MiB). External URLs are blocked.
      </p>
    </div>
  );
}
