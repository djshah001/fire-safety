import axios from 'axios';
import { ZodError } from 'zod';
import { translateApiErrorCode } from '@/lib/errorMessages';

export type ApiEnvelope<T> = {
  data: T;
  requestId: string;
  meta?: Record<string, unknown>;
};

export type ApiErrorEnvelope = {
  error: {
    code: string;
    message: string;
    fieldErrors?: Array<{ path: string; message: string }>;
  };
  requestId: string;
};

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api/v1',
  timeout: 15_000,
  withCredentials: true,
  headers: {
    Accept: 'application/json',
  },
});

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const DEFAULT_CSRF_COOKIE_NAME = 'fs_csrf';

let runtimeCsrfCookieName = DEFAULT_CSRF_COOKIE_NAME;
let csrfBootstrapInitialized = false;
let csrfBootstrapPromise: Promise<string> | null = null;

export function getRuntimeCsrfCookieName() {
  return runtimeCsrfCookieName;
}

export function setRuntimeCsrfCookieName(name?: string | null) {
  const trimmed = name?.trim();
  runtimeCsrfCookieName = trimmed ? trimmed : DEFAULT_CSRF_COOKIE_NAME;
  csrfBootstrapInitialized = true;
}

export function resetRuntimeCsrfForTests() {
  runtimeCsrfCookieName = DEFAULT_CSRF_COOKIE_NAME;
  csrfBootstrapInitialized = false;
  csrfBootstrapPromise = null;
}

export async function ensureCsrfCookieNameReady(): Promise<string> {
  if (csrfBootstrapInitialized) {
    return runtimeCsrfCookieName;
  }
  if (!csrfBootstrapPromise) {
    csrfBootstrapPromise = apiClient
      .get<ApiEnvelope<{ csrfCookieName?: string }>>('/platform/bootstrap')
      .then((response) => {
        setRuntimeCsrfCookieName(response.data?.data?.csrfCookieName);
        return runtimeCsrfCookieName;
      })
      .catch(() => DEFAULT_CSRF_COOKIE_NAME)
      .finally(() => {
        csrfBootstrapPromise = null;
      });
  }
  return csrfBootstrapPromise;
}

function readCookie(name: string) {
  if (typeof document === 'undefined') return undefined;
  const prefix = `${encodeURIComponent(name)}=`;
  const value = document.cookie.split('; ').find((cookie) => cookie.startsWith(prefix));
  return value ? decodeURIComponent(value.slice(prefix.length)) : undefined;
}

apiClient.interceptors.request.use(async (config) => {
  const method = (config.method ?? 'GET').toUpperCase();
  if (!safeMethods.has(method)) {
    if (!csrfBootstrapInitialized) {
      await ensureCsrfCookieNameReady();
    }
    const csrfToken = readCookie(runtimeCsrfCookieName);
    if (csrfToken) config.headers.set('X-CSRF-Token', csrfToken);
  }
  return config;
});

export function getApiErrorCode(error: unknown): string | undefined {
  if (axios.isAxiosError<ApiErrorEnvelope>(error)) {
    return error.response?.data?.error?.code;
  }
  return undefined;
}

export function isStaleVersionError(error: unknown): boolean {
  if (!axios.isAxiosError<ApiErrorEnvelope>(error)) return false;
  return error.response?.status === 409 && error.response?.data?.error?.code === 'STALE_VERSION';
}

export function getApiErrorMessage(error: unknown, fallback = 'The request could not be completed.') {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => issue.message).join(' ');
  }
  if (axios.isAxiosError<ApiErrorEnvelope>(error)) {
    const status = error.response?.status;
    const apiError = error.response?.data?.error;
    if (apiError?.fieldErrors?.length) {
      return apiError.fieldErrors
        .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
        .join(' ');
    }
    if (apiError?.code || apiError?.message) {
      return translateApiErrorCode(apiError.code, apiError.message, fallback);
    }
    const rawMsg = (error.response?.data as { message?: unknown } | undefined)?.message;
    if (typeof rawMsg === 'string' && rawMsg.trim().length > 0) {
      return rawMsg;
    }
    if (status === 413) return 'The uploaded file exceeds the maximum allowed size.';
    if (status === 415) return 'This file type or content was rejected by server validation.';
    if (status === 429) return 'Upload rate or quota limit reached. Please try again later.';
    if (status === 507) return 'Server storage capacity is low. Please contact an administrator.';
    if (error.message && error.message.trim().length > 0) {
      return error.message;
    }
    return fallback;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}
