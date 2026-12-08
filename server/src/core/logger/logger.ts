import pino from 'pino';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { env } from '../../config/env.js';

const isDevelopment = env.NODE_ENV === 'development';

const sensitiveFields = [
  'password',
  'passwordHash',
  'currentPassword',
  'newPassword',
  'confirmPassword',
  'token',
  'accessToken',
  'refreshToken',
  'resetToken',
  'secret',
  'clientSecret',
  'webhookSecret',
  'apiKey',
  'otp',
  'rawPayload',
  'providerWebhookPayloadJson',
];

export function sanitizeLoggedPath(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  const pathOnly = rawUrl.split('?')[0] ?? rawUrl;
  return pathOnly.replace(/(\/webhooks\/messaging\/[^/]+\/)[^/]+/g, '$1[REDACTED]');
}

export const logger = pino({
  level: env.LOG_LEVEL ?? 'info',

  base: {
    service: 'fire-safety-api',
    environment: env.NODE_ENV,
    companyProfileKey: env.COMPANY_PROFILE_KEY,
  },

  timestamp: pino.stdTimeFunctions.isoTime,

  serializers: {
    err: pino.stdSerializers.err,
    error: pino.stdSerializers.err,

    req(req: IncomingMessage & { id?: string | number }) {
      return {
        method: req.method,
        // Exclude query parameters and webhook path tokens, which may contain secrets.
        path: sanitizeLoggedPath(req.url),
      };
    },

    res(res: ServerResponse) {
      return {
        statusCode: res.statusCode,
      };
    },
  },

  redact: {
    paths: [
      ...sensitiveFields.flatMap((field) => [
        field,
        `*.${field}`,
        `*.*.${field}`,
      ]),
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      'req.headers["x-webhook-secret"]',
      'res.headers["set-cookie"]',
      'headers.authorization',
      'headers.cookie',
      'headers["x-api-key"]',
      'headers["x-webhook-secret"]',
      'headers["set-cookie"]',
    ],
    censor: '[REDACTED]',
  },

  ...(isDevelopment && {
    transport: {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'SYS:yyyy-mm-dd HH:MM:ss.l',
        ignore: 'pid,hostname,service,environment',
        singleLine: true,
        messageFormat: '{msg}',
      },
    },
  }),
});
