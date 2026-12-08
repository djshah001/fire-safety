import path from 'node:path';
import { config } from 'dotenv';
import { z } from 'zod';

config();

const cookieNameRegex = /^[a-zA-Z0-9_-]{3,40}$/;

const optionalDomainSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value),
  z
    .string()
    .regex(/^[a-zA-Z0-9.-]+$/, 'COOKIE_DOMAIN must contain only valid hostname characters.')
    .refine(
      (value) => !value.includes('..') && !value.startsWith('-') && !value.endsWith('-'),
      'COOKIE_DOMAIN must be a valid domain.',
    )
    .optional(),
);

const optionalWebhookSecretSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value),
  z.string().min(32, 'Webhook secrets must be at least 32 characters.').max(256).optional(),
);

const optionalEmailSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value),
  z.email().max(254).optional(),
);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(5_000),
  APP_ORIGIN: z.url().default('http://localhost:5173'),
  COMPANY_PROFILE_KEY: z.enum(['fire_relief', 'kanha_fire_safety']).optional(),
  SESSION_COOKIE_NAME: z
    .string()
    .regex(cookieNameRegex, 'SESSION_COOKIE_NAME must be 3-40 alphanumeric, underscore, or hyphen characters.')
    .default('fs_session'),
  CSRF_COOKIE_NAME: z
    .string()
    .regex(cookieNameRegex, 'CSRF_COOKIE_NAME must be 3-40 alphanumeric, underscore, or hyphen characters.')
    .default('fs_csrf'),
  COOKIE_DOMAIN: optionalDomainSchema,
  DATABASE_URL: z.string().min(1).refine(
    (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
    'DATABASE_URL must be a PostgreSQL connection URL.',
  ),
  BUSINESS_TIMEZONE: z.string().min(1).default('Asia/Kolkata'),
  UPLOAD_ROOT: z.string().min(1).default('./uploads'),
  FILE_CLEANUP_MODE: z.enum(['off', 'dry_run', 'quarantine']).default('dry_run'),
  FILE_CLEANUP_NESTED_MODE: z.enum(['off', 'dry_run', 'quarantine']).optional(),
  FILE_CLEANUP_MAX_PER_RUN: z.coerce.number().int().min(1).max(5_000).default(500),
  FILE_CLEANUP_STAGING_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(24),
  FILE_CLEANUP_ORPHAN_DAYS: z.coerce.number().int().min(1).max(365).default(7),
  FILE_CLEANUP_TRASH_DAYS: z.coerce.number().int().min(1).max(365).default(14),
  UPLOAD_AV_MODE: z.enum(['disabled', 'clamav', 'hook']).default('disabled'),
  UPLOAD_MIN_FREE_BYTES: z.coerce.number().int().min(1_048_576).default(100 * 1_048_576),
  UPLOAD_USER_DAILY_QUOTA_FILES: z.coerce.number().int().min(10).max(10_000).default(500),
  UPLOAD_USER_DAILY_QUOTA_BYTES: z.coerce.number().int().min(1_048_576).default(2 * 1024 * 1_048_576),
  UPLOAD_USER_MAX_CONCURRENT: z.coerce.number().int().min(1).max(20).default(4),
  PUPPETEER_EXECUTABLE_PATH: z.string().trim().min(1).optional(),
  PDF_LOGO_PATH: z.string().trim().min(1).optional(),
  PDF_RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(2),
  PDF_RENDER_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(60_000).default(30_000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  MESSAGING_WEBHOOK_SECRET: optionalWebhookSecretSchema,
  MESSAGING_WEBHOOK_SECRET_MSG91: optionalWebhookSecretSchema,
  MESSAGING_WEBHOOK_SECRET_TWILIO: optionalWebhookSecretSchema,
  MESSAGING_WEBHOOK_SECRET_SMTP: optionalWebhookSecretSchema,
  MESSAGING_WEBHOOK_SECRET_GENERIC: optionalWebhookSecretSchema,
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 30).default(12),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(60),
  MAIL_DELIVERY_MODE: z.enum(['disabled', 'local-file', 'smtp']).default('disabled'),
  LOCAL_MAILBOX_ROOT: z.string().min(1).default('./.local/mailbox'),
  SMTP_HOST: z.string().trim().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  SMTP_USER: z.string().trim().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM: z.email().max(254).optional(),
  SECURITY_ALERT_EMAIL: optionalEmailSchema,
  MSG91_AUTH_KEY: z.string().trim().min(1).optional(),
  MSG91_WHATSAPP_INTEGRATED_NUMBER: z.string().trim().min(1).optional(),
  MSG91_WHATSAPP_TEMPLATE_NAME: z.string().trim().min(1).default('vendor_onboarding_invitation'),
  BOOTSTRAP_COMPANY_NAME: z.string().min(1).max(160).optional(),
  BOOTSTRAP_BRANCH_NAME: z.string().min(1).max(120).optional(),
  BOOTSTRAP_ADMIN_NAME: z.string().min(2).max(120).optional(),
  BOOTSTRAP_ADMIN_EMAIL: z.email().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(6).max(200).optional(),
}).superRefine((value, context) => {
  if (value.NODE_ENV === 'production' && !value.COMPANY_PROFILE_KEY) {
    context.addIssue({
      code: 'custom',
      path: ['COMPANY_PROFILE_KEY'],
      message: 'COMPANY_PROFILE_KEY is required in production.',
    });
  }
  if (value.NODE_ENV === 'production' && !path.isAbsolute(value.UPLOAD_ROOT)) {
    context.addIssue({
      code: 'custom',
      path: ['UPLOAD_ROOT'],
      message: 'UPLOAD_ROOT must be an absolute path in production.',
    });
  }
  if (value.SESSION_COOKIE_NAME === value.CSRF_COOKIE_NAME) {
    context.addIssue({
      code: 'custom',
      path: ['CSRF_COOKIE_NAME'],
      message: 'SESSION_COOKIE_NAME and CSRF_COOKIE_NAME must be distinct.',
    });
  }
  if (value.NODE_ENV === 'production' && value.MAIL_DELIVERY_MODE === 'local-file') {
    context.addIssue({
      code: 'custom',
      path: ['MAIL_DELIVERY_MODE'],
      message: 'local-file mail delivery is not allowed in production.',
    });
  }
  if (
    value.NODE_ENV === 'production' &&
    !value.MESSAGING_WEBHOOK_SECRET &&
    !value.MESSAGING_WEBHOOK_SECRET_MSG91 &&
    !value.MESSAGING_WEBHOOK_SECRET_TWILIO &&
    !value.MESSAGING_WEBHOOK_SECRET_SMTP &&
    !value.MESSAGING_WEBHOOK_SECRET_GENERIC
  ) {
    context.addIssue({
      code: 'custom',
      path: ['MESSAGING_WEBHOOK_SECRET'],
      message: 'MESSAGING_WEBHOOK_SECRET (or a provider-specific MESSAGING_WEBHOOK_SECRET_<PROVIDER>) is required in production.',
    });
  }
  if (value.MAIL_DELIVERY_MODE === 'smtp') {
    if (!value.SMTP_HOST) {
      context.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'SMTP_HOST is required in smtp mail mode.' });
    }
    if (!value.SMTP_FROM) {
      context.addIssue({ code: 'custom', path: ['SMTP_FROM'], message: 'SMTP_FROM is required in smtp mail mode.' });
    }
    if (Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASSWORD)) {
      context.addIssue({
        code: 'custom',
        path: [value.SMTP_USER ? 'SMTP_PASSWORD' : 'SMTP_USER'],
        message: 'SMTP_USER and SMTP_PASSWORD must be configured together.',
      });
    }
  }
}).transform((value) => ({
  ...value,
  COMPANY_PROFILE_KEY: value.COMPANY_PROFILE_KEY ?? ('fire_relief' as const),
  FILE_CLEANUP_NESTED_MODE: value.FILE_CLEANUP_NESTED_MODE ?? value.FILE_CLEANUP_MODE,
}));

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid environment configuration: ${details}`);
}

export const env = parsed.data;
export type Environment = typeof env;
