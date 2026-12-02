import { eq } from 'drizzle-orm';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import { db } from '../database/db.js';
import { companyCommercialSettings } from '../database/schema/index.js';

export type PrefixQueryExecutor = Pick<typeof db, 'select'>;

export function sanitizeDocumentNumberPrefix(
  rawPrefix: string | null | undefined,
  fallback: string = activeCompanyProfile.defaults.defaultDocumentPrefix,
): string {
  const clean = (value: string | null | undefined) =>
    (value ?? '')
      .trim()
      .replace(/-+$/, '')
      .replace(/[^A-Za-z0-9]/g, '');

  const candidate = clean(rawPrefix);
  if (candidate.length > 0) {
    return candidate.slice(0, 12);
  }

  const cleanFallback = clean(fallback);
  return (cleanFallback.length > 0 ? cleanFallback : 'FS').slice(0, 12);
}

export function formatCompanyPrefixedCode(
  companyPrefix: string,
  documentCode: string,
  fallback: string = activeCompanyProfile.defaults.defaultDocumentPrefix,
): string {
  const safePrefix = sanitizeDocumentNumberPrefix(companyPrefix, fallback);
  const normalizedCode = documentCode.trim().replace(/^-+/, '');
  return `${safePrefix}-${normalizedCode}`;
}

export function applyCompanyDocumentPrefix(
  templateOrPrefix: string,
  companyPrefix: string,
  fallback: string = activeCompanyProfile.defaults.defaultDocumentPrefix,
): string {
  if (!templateOrPrefix.startsWith('FS-')) {
    return templateOrPrefix;
  }
  const safePrefix = sanitizeDocumentNumberPrefix(companyPrefix, fallback);
  return `${safePrefix}-${templateOrPrefix.slice(3)}`;
}

export async function resolveCompanyDocumentPrefix(
  executor: PrefixQueryExecutor,
  companyId: string,
  fallback: string = activeCompanyProfile.defaults.defaultDocumentPrefix,
): Promise<string> {
  const [settingsRow] = await executor
    .select({ documentNumberPrefix: companyCommercialSettings.documentNumberPrefix })
    .from(companyCommercialSettings)
    .where(eq(companyCommercialSettings.companyId, companyId))
    .limit(1);

  return sanitizeDocumentNumberPrefix(settingsRow?.documentNumberPrefix, fallback);
}
