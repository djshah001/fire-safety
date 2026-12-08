import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { env } from '../../config/env.js';
import { getRequestId } from '../../core/http/requestContext.js';

/**
 * Shared-secret authentication for provider delivery webhooks (no session cookie exists on these calls).
 *
 * Secret lookup (first match wins from validated `env`):
 *   MESSAGING_WEBHOOK_SECRET_<PROVIDER>   e.g. MESSAGING_WEBHOOK_SECRET_MSG91
 *   MESSAGING_WEBHOOK_SECRET
 * Presented as:
 *   - `X-Webhook-Secret: <secret>` header, OR
 *   - `Authorization: Bearer <secret>` header, OR
 *   - `:token` URL path segment (`/webhooks/messaging/:provider/:token`) for providers such as
 *     MSG91 native DLR webhooks that do not support custom request headers.
 *
 * Fails CLOSED: with no secret configured (>= 32 chars) the endpoint answers 503 and accepts nothing.
 */
const digest = (value: string) => createHash('sha256').update(value).digest();

export type WebhookSecretConfig = {
  MESSAGING_WEBHOOK_SECRET?: string;
  MESSAGING_WEBHOOK_SECRET_MSG91?: string;
  MESSAGING_WEBHOOK_SECRET_TWILIO?: string;
  MESSAGING_WEBHOOK_SECRET_SMTP?: string;
  MESSAGING_WEBHOOK_SECRET_GENERIC?: string;
  [key: string]: unknown;
};

export function constantTimeEquals(presented: string, expected: string): boolean {
  // Hash first so differing lengths do not leak through timingSafeEqual's length requirement.
  return timingSafeEqual(digest(presented), digest(expected));
}

export function resolveWebhookSecret(
  provider: string,
  environment: WebhookSecretConfig = env,
): string | undefined {
  const key = provider.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const providerValue = environment[`MESSAGING_WEBHOOK_SECRET_${key}`];
  const fallbackValue = environment.MESSAGING_WEBHOOK_SECRET;
  const secret =
    typeof providerValue === 'string' && providerValue.trim().length > 0
      ? providerValue.trim()
      : typeof fallbackValue === 'string' && fallbackValue.trim().length > 0
        ? fallbackValue.trim()
        : undefined;
  return secret && secret.length >= 32 ? secret : undefined;
}

function presentedSecret(req: Request): string | undefined {
  const header = req.get('x-webhook-secret');
  if (header) return header;
  const auth = req.get('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const pathToken = req.params?.token;
  return typeof pathToken === 'string' && pathToken.trim().length > 0 ? pathToken.trim() : undefined;
}

function reject(req: Request, res: Response, status: 401 | 503, code: string, message: string) {
  res.status(status).json({ error: { code, message }, requestId: getRequestId(req) });
}

export function createVerifyMessagingWebhook(
  getConfig: () => WebhookSecretConfig = () => env,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const provider = String(req.params.provider ?? '');
    const expected = resolveWebhookSecret(provider, getConfig());
    if (!expected) {
      reject(req, res, 503, 'WEBHOOK_NOT_CONFIGURED', 'Webhook authentication is not configured.');
      return;
    }
    const presented = presentedSecret(req);
    if (!presented || !constantTimeEquals(presented, expected)) {
      reject(req, res, 401, 'WEBHOOK_UNAUTHORIZED', 'Invalid webhook credentials.');
      return;
    }
    next();
  };
}

export const verifyMessagingWebhook: RequestHandler = createVerifyMessagingWebhook();
