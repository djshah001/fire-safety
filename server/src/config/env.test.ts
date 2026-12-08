import { describe, expect, it } from 'vitest';
import { envSchema } from './env.js';

const baseEnvironment = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/fire_safety_test',
};

describe('environment validation', () => {
  it('requires the SMTP host and sender when SMTP delivery is enabled', () => {
    const parsed = envSchema.safeParse({ ...baseEnvironment, MAIL_DELIVERY_MODE: 'smtp' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.map((issue) => issue.path.join('.'))).toEqual(
        expect.arrayContaining(['SMTP_HOST', 'SMTP_FROM']),
      );
    }
  });

  it('requires SMTP credentials as a pair and parses secure mode explicitly', () => {
    expect(envSchema.safeParse({
      ...baseEnvironment,
      MAIL_DELIVERY_MODE: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_FROM: 'notifications@example.test',
      SMTP_USER: 'mailer',
    }).success).toBe(false);

    const parsed = envSchema.safeParse({
      ...baseEnvironment,
      MAIL_DELIVERY_MODE: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_FROM: 'notifications@example.test',
      SMTP_USER: 'mailer',
      SMTP_PASSWORD: 'secret',
      SMTP_SECURE: 'true',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.SMTP_SECURE).toBe(true);
  });

  it('rejects the local mailbox transport in production', () => {
    const parsed = envSchema.safeParse({
      ...baseEnvironment,
      NODE_ENV: 'production',
      COMPANY_PROFILE_KEY: 'fire_relief',
      UPLOAD_ROOT: '/var/lib/fire-relief/uploads',
      MAIL_DELIVERY_MODE: 'local-file',
    });
    expect(parsed.success).toBe(false);
  });

  it('provides safe non-production defaults for profile key and cookie names', () => {
    const parsed = envSchema.safeParse(baseEnvironment);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.COMPANY_PROFILE_KEY).toBe('fire_relief');
      expect(parsed.data.SESSION_COOKIE_NAME).toBe('fs_session');
      expect(parsed.data.CSRF_COOKIE_NAME).toBe('fs_csrf');
      expect(parsed.data.COOKIE_DOMAIN).toBeUndefined();
    }
  });

  it('requires COMPANY_PROFILE_KEY and absolute UPLOAD_ROOT in production', () => {
    const missingProfile = envSchema.safeParse({
      ...baseEnvironment,
      NODE_ENV: 'production',
      UPLOAD_ROOT: '/var/lib/kanha/uploads',
      MAIL_DELIVERY_MODE: 'disabled',
    });
    expect(missingProfile.success).toBe(false);
    if (!missingProfile.success) {
      expect(missingProfile.error.issues.map((issue) => issue.path.join('.'))).toContain('COMPANY_PROFILE_KEY');
    }

    const relativeUploads = envSchema.safeParse({
      ...baseEnvironment,
      NODE_ENV: 'production',
      COMPANY_PROFILE_KEY: 'kanha_fire_safety',
      UPLOAD_ROOT: './uploads',
      MAIL_DELIVERY_MODE: 'disabled',
    });
    expect(relativeUploads.success).toBe(false);
    if (!relativeUploads.success) {
      expect(relativeUploads.error.issues.map((issue) => issue.path.join('.'))).toContain('UPLOAD_ROOT');
    }

    const validProd = envSchema.safeParse({
      ...baseEnvironment,
      NODE_ENV: 'production',
      COMPANY_PROFILE_KEY: 'kanha_fire_safety',
      UPLOAD_ROOT: '/var/lib/kanha/uploads',
      SESSION_COOKIE_NAME: 'kanha_session',
      CSRF_COOKIE_NAME: 'kanha_csrf',
      MAIL_DELIVERY_MODE: 'disabled',
      MESSAGING_WEBHOOK_SECRET: 'a'.repeat(32),
    });
    expect(validProd.success).toBe(true);
    if (validProd.success) {
      expect(validProd.data.COMPANY_PROFILE_KEY).toBe('kanha_fire_safety');
      expect(validProd.data.SESSION_COOKIE_NAME).toBe('kanha_session');
      expect(validProd.data.CSRF_COOKIE_NAME).toBe('kanha_csrf');
    }
  });

  it('validates safe distinct cookie names and optional COOKIE_DOMAIN', () => {
    expect(envSchema.safeParse({
      ...baseEnvironment,
      SESSION_COOKIE_NAME: 'bad;name',
    }).success).toBe(false);

    expect(envSchema.safeParse({
      ...baseEnvironment,
      SESSION_COOKIE_NAME: 'same_cookie',
      CSRF_COOKIE_NAME: 'same_cookie',
    }).success).toBe(false);

    expect(envSchema.safeParse({
      ...baseEnvironment,
      COOKIE_DOMAIN: 'https://bad.example.com',
    }).success).toBe(false);

    const parsedDomain = envSchema.safeParse({
      ...baseEnvironment,
      COOKIE_DOMAIN: 'erp.kanha.example',
    });
    expect(parsedDomain.success).toBe(true);
    if (parsedDomain.success) {
      expect(parsedDomain.data.COOKIE_DOMAIN).toBe('erp.kanha.example');
    }
  });

  it('requires at least one >= 32-char webhook secret in production and validates TRUST_PROXY_HOPS', () => {
    const missingWebhookSecret = envSchema.safeParse({
      ...baseEnvironment,
      NODE_ENV: 'production',
      COMPANY_PROFILE_KEY: 'fire_relief',
      UPLOAD_ROOT: '/var/lib/fr/uploads',
      MAIL_DELIVERY_MODE: 'disabled',
    });
    expect(missingWebhookSecret.success).toBe(false);

    const shortWebhookSecret = envSchema.safeParse({
      ...baseEnvironment,
      NODE_ENV: 'production',
      COMPANY_PROFILE_KEY: 'fire_relief',
      UPLOAD_ROOT: '/var/lib/fr/uploads',
      MAIL_DELIVERY_MODE: 'disabled',
      MESSAGING_WEBHOOK_SECRET_MSG91: 'too-short',
    });
    expect(shortWebhookSecret.success).toBe(false);

    const providerWebhookSecret = envSchema.safeParse({
      ...baseEnvironment,
      NODE_ENV: 'production',
      COMPANY_PROFILE_KEY: 'fire_relief',
      UPLOAD_ROOT: '/var/lib/fr/uploads',
      MAIL_DELIVERY_MODE: 'disabled',
      MESSAGING_WEBHOOK_SECRET_MSG91: 'm'.repeat(32),
      TRUST_PROXY_HOPS: '1',
    });
    expect(providerWebhookSecret.success).toBe(true);
    if (providerWebhookSecret.success) {
      expect(providerWebhookSecret.data.TRUST_PROXY_HOPS).toBe(1);
    }

    const devDefaults = envSchema.safeParse(baseEnvironment);
    expect(devDefaults.success).toBe(true);
    if (devDefaults.success) {
      expect(devDefaults.data.TRUST_PROXY_HOPS).toBe(0);
    }
    expect(envSchema.safeParse({ ...baseEnvironment, TRUST_PROXY_HOPS: '11' }).success).toBe(false);
  });

  it('validates FILE_CLEANUP_MODE and upload safety defaults', () => {
    const defaults = envSchema.safeParse(baseEnvironment);
    expect(defaults.success).toBe(true);
    if (defaults.success) {
      expect(defaults.data.FILE_CLEANUP_MODE).toBe('dry_run');
      expect(defaults.data.FILE_CLEANUP_STAGING_HOURS).toBe(24);
      expect(defaults.data.FILE_CLEANUP_ORPHAN_DAYS).toBe(7);
      expect(defaults.data.FILE_CLEANUP_TRASH_DAYS).toBe(14);
      expect(defaults.data.UPLOAD_AV_MODE).toBe('disabled');
    }

    expect(
      envSchema.safeParse({ ...baseEnvironment, FILE_CLEANUP_MODE: 'delete_all' }).success,
    ).toBe(false);
    expect(
      envSchema.safeParse({ ...baseEnvironment, UPLOAD_AV_MODE: 'magic' }).success,
    ).toBe(false);
  });
});
