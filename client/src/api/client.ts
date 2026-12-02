import axios from 'axios';
import { ZodError } from 'zod';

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

export function getApiErrorMessage(error: unknown, fallback = 'The request could not be completed.') {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => issue.message).join(' ');
  }
  if (axios.isAxiosError<ApiErrorEnvelope>(error)) {
    const apiError = error.response?.data?.error;
    if (apiError?.fieldErrors?.length) {
      return apiError.fieldErrors.map((issue) => `${issue.path}: ${issue.message}`).join(' ');
    }
    return apiError?.message ?? fallback;
  }
  return fallback;
}
