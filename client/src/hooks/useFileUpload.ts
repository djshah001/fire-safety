import { useCallback, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { apiClient, getApiErrorCode, getApiErrorMessage, type ApiEnvelope } from '@/api/client';
import { uploadPolicyQuery, type UploadPolicyEntry, type UploadPolicyKey } from '@/api/platform';

export type UploadStatus = 'idle' | 'uploading' | 'success' | 'error' | 'aborted';

export type UseFileUploadOptions = {
  policyKey?: UploadPolicyKey;
};

export function useUploadPolicy(policyKey?: UploadPolicyKey): UploadPolicyEntry | undefined {
  const { data } = useQuery({
    ...uploadPolicyQuery(),
    enabled: Boolean(policyKey),
  });
  return policyKey ? data?.policies?.[policyKey] : undefined;
}

function fileExtension(name: string) {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

export function validateFilesAgainstPolicy(files: File[], policy?: UploadPolicyEntry): string | null {
  if (!policy || files.length === 0) return null;
  if (files.length > policy.maxFiles) {
    return `You can upload at most ${policy.maxFiles} ${policy.maxFiles === 1 ? 'file' : 'files'} at once.`;
  }
  const mimeSet = new Set(policy.allowedMimeTypes.map((m) => m.toLowerCase()));
  const extSet = new Set(policy.allowedExtensions.map((e) => e.toLowerCase()));
  for (const file of files) {
    const ext = fileExtension(file.name);
    const mimeLower = file.type.toLowerCase();
    const mimeOk = Boolean(file.type) && mimeSet.has(mimeLower);
    const extOk = Boolean(ext) && extSet.has(ext);
    const cadFallbackOk =
      ['.dwg', '.dxf', '.dwf'].includes(ext) &&
      extOk &&
      (mimeLower === '' || mimeLower === 'application/octet-stream' || mimeOk);
    if (!mimeOk && !extOk && !cadFallbackOk) {
      return `${file.name}: Unsupported file type. Allowed: ${policy.allowedExtensions.join(', ')}.`;
    }
    const maxBytes = (ext ? policy.maxFileBytesByExtension?.[ext] : undefined) ?? policy.maxFileBytes;
    if (file.size <= 0 || file.size > maxBytes) {
      const mib = (maxBytes / (1024 * 1024)).toFixed(1);
      return `${file.name}: File size must be between 1 byte and ${mib} MiB.`;
    }
  }
  return null;
}

export function useFileUpload(options: UseFileUploadOptions = {}) {
  const policy = useUploadPolicy(options.policyKey);
  const controllerRef = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<UploadStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const abort = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus('aborted');
    setProgress(0);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    setErrorCode(null);
    if (status === 'error' || status === 'aborted') {
      setStatus('idle');
    }
  }, [status]);

  const upload = useCallback(
    async <TResponse = unknown>(params: {
      url: string;
      files: File[];
      fieldName?: string;
      extraFields?: Record<string, string>;
      headers?: Record<string, string>;
    }): Promise<TResponse> => {
      const validationMessage = validateFilesAgainstPolicy(params.files, policy);
      if (validationMessage) {
        setError(validationMessage);
        setErrorCode('VALIDATION_ERROR');
        setStatus('error');
        throw new Error(validationMessage);
      }

      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      setStatus('uploading');
      setProgress(0);
      setError(null);
      setErrorCode(null);

      const formData = new FormData();
      if (params.extraFields) {
        for (const [k, v] of Object.entries(params.extraFields)) {
          formData.append(k, v);
        }
      }
      const field = params.fieldName ?? (params.files.length > 1 ? 'files' : 'file');
      for (const file of params.files) {
        formData.append(field, file);
      }

      try {
        const response = await apiClient.post<ApiEnvelope<TResponse>>(params.url, formData, {
          signal: controller.signal,
          headers: params.headers,
          onUploadProgress: (evt) => {
            if (evt.total && evt.total > 0) {
              setProgress(Math.min(100, Math.round((evt.loaded * 100) / evt.total)));
            }
          },
        });
        setProgress(100);
        setStatus('success');
        return response.data.data;
      } catch (err) {
        if (axios.isCancel(err) || (err as { name?: string })?.name === 'CanceledError') {
          setStatus('aborted');
          setProgress(0);
          throw err;
        }
        const message = getApiErrorMessage(err, 'File upload failed.');
        setError(message);
        setErrorCode(getApiErrorCode(err) ?? null);
        setStatus('error');
        throw err;
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
      }
    },
    [policy],
  );

  return {
    policy,
    status,
    progress,
    uploading: status === 'uploading',
    error,
    errorCode,
    upload,
    abort,
    clearError,
  };
}
