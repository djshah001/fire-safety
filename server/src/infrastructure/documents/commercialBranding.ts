import { readFile, stat } from 'node:fs/promises';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import { sanitizeDocumentNumberPrefix } from './documentNumberPrefix.js';
import { eq } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { db } from '../database/db.js';
import { companies } from '../database/schema/organizations.js';
import {
  companyCommercialSettings,
  type CompanyBankDetails,
} from '../database/schema/platform.js';
import { resolvePrivateFile } from '../storage/localFileStorage.js';

export type ResolvedCommercialBranding = {
  isProductionCommercialEnabled: boolean;
  companyName: string;
  legalName: string | null;
  tradeName: string | null;
  tagline: string | null;
  addressLine: string | null;
  gstin: string | null;
  pan: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  bankDetailsText: string | null;
  documentNumberPrefix: string;
  logoDataUrl?: string;
};

async function readLogoAsDataUrl(filePath: string): Promise<string | undefined> {
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size > 512 * 1_024) return undefined;
    const bytes = await readFile(filePath);
    const isPng = bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isJpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!isPng && !isJpeg) return undefined;
    return `data:image/${isPng ? 'png' : 'jpeg'};base64,${bytes.toString('base64')}`;
  } catch {
    return undefined;
  }
}

export function formatBankDetailsText(bank?: CompanyBankDetails | null): string | null {
  if (!bank) return null;
  const parts = [
    bank.bankName ? `Bank: ${bank.bankName}` : null,
    bank.accountName ? `A/c Name: ${bank.accountName}` : null,
    bank.accountNumber ? `A/c No: ${bank.accountNumber}` : null,
    bank.ifscCode ? `IFSC: ${bank.ifscCode}` : null,
    bank.branchName ? `Branch: ${bank.branchName}` : null,
    bank.upiId ? `UPI: ${bank.upiId}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' | ') : null;
}

export async function resolveCompanyCommercialBranding(
  companyId?: string,
): Promise<ResolvedCommercialBranding> {
  let settingsRow: typeof companyCommercialSettings.$inferSelect | undefined;
  let companyRow: { name: string } | undefined;

  if (companyId) {
    const [settings, company] = await Promise.all([
      db
        .select()
        .from(companyCommercialSettings)
        .where(eq(companyCommercialSettings.companyId, companyId))
        .limit(1)
        .then((r) => r[0]),
      db
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, companyId))
        .limit(1)
        .then((r) => r[0]),
    ]);
    settingsRow = settings;
    companyRow = company;
  }

  let logoDataUrl: string | undefined;
  if (settingsRow?.logoStorageName) {
    logoDataUrl = await readLogoAsDataUrl(resolvePrivateFile(settingsRow.logoStorageName));
  }
  if (!logoDataUrl && env.PDF_LOGO_PATH) {
    logoDataUrl = await readLogoAsDataUrl(env.PDF_LOGO_PATH);
  }

  const fallbackName = companyRow?.name ?? activeCompanyProfile.defaults.defaultTradeName;
  return {
    isProductionCommercialEnabled: settingsRow?.isProductionCommercialEnabled ?? false,
    companyName: settingsRow?.tradeName || settingsRow?.legalName || fallbackName,
    legalName: settingsRow?.legalName ?? null,
    tradeName: settingsRow?.tradeName ?? null,
    tagline: settingsRow?.tagline ?? null,
    addressLine: settingsRow?.addressLine ?? null,
    gstin: settingsRow?.gstin ?? null,
    pan: settingsRow?.pan ?? null,
    contactPhone: settingsRow?.contactPhone ?? null,
    contactEmail: settingsRow?.contactEmail ?? null,
    bankDetailsText: formatBankDetailsText(settingsRow?.bankAccountDetailsJson),
    documentNumberPrefix: sanitizeDocumentNumberPrefix(
      settingsRow?.documentNumberPrefix,
      activeCompanyProfile.defaults.defaultDocumentPrefix,
    ),
    logoDataUrl,
  };
}
