import { readFile, stat } from 'node:fs/promises';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import {
  normalizeSectionBandColor,
  resolveCompanyQuotationSettings,
  type CompanyQuotationSettings,
  type PdfHeaderMode,
} from '@fire-safety/shared/pdf-templates';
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
  fullLetterheadStorageName: string | null;
  fullFooterStorageName: string | null;
  brochureStorageName: string | null;
  logoStorageName: string | null;
  signatureStorageName: string | null;
  stampStorageName: string | null;
  fullLetterheadDataUrl?: string;
  fullFooterDataUrl?: string;
  brochureDataUrl?: string;
  logoDataUrl?: string;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  hasExplicitSummaryCover?: boolean;
  quotationSettings: CompanyQuotationSettings;
};

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function isSafeImageDataUrl(value?: string | null): value is string {
  return Boolean(value && SAFE_IMAGE_DATA_URL_RE.test(value));
}

export function hasActiveFooterBanner(
  fullFooterDataUrl?: string | null,
  showFooterBanner?: boolean,
): boolean {
  return showFooterBanner !== false && isSafeImageDataUrl(fullFooterDataUrl);
}

function escapeBrandingHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPdfDocumentHeaderHtml(options: {
  companyName: string;
  subtitle?: string | null;
  addressLine?: string | null;
  gstin?: string | null;
  contact?: string | null;
  accentColor?: string | null;
  headerMode?: PdfHeaderMode;
  fullLetterheadDataUrl?: string | null;
  logoDataUrl?: string | null;
  rightMetaHtml: string;
  fullBannerStripHtml?: string | null;
}): string {
  const accent = normalizeSectionBandColor(options.accentColor, '#0f172a');
  const safeBanner = isSafeImageDataUrl(options.fullLetterheadDataUrl)
    ? options.fullLetterheadDataUrl
    : null;
  const safeLogo = isSafeImageDataUrl(options.logoDataUrl) ? options.logoDataUrl : null;
  const useFullBanner = options.headerMode === 'full_letterhead' && safeBanner;

  if (useFullBanner) {
    return `<div class="pdf-doc-header" style="margin-bottom:12px;">
      <div class="full-letterhead-banner" style="width:100%;border-bottom:2px solid ${accent};padding-bottom:6px;margin-bottom:8px;text-align:center;">
        <img src="${safeBanner}" alt="Full letterhead" style="width:100%;max-height:130px;object-fit:contain;display:block;margin:0 auto;" />
      </div>
      ${
        options.fullBannerStripHtml
          ? `<div style="border-bottom:1px solid #e2e8f0;padding-bottom:8px;">${options.fullBannerStripHtml}</div>`
          : `<div style="display:flex;justify-content:flex-end;align-items:flex-start;text-align:right;border-bottom:1px solid #cbd5e1;padding-bottom:8px;">
              <div>${options.rightMetaHtml}</div>
            </div>`
      }
    </div>`;
  }

  return `<div class="header pdf-doc-header" style="display:flex;justify-content:space-between;align-items:flex-start;gap:14px;border-bottom:2px solid ${accent};padding-bottom:10px;margin-bottom:12px;">
    <div style="display:flex;align-items:flex-start;gap:10px;min-width:0;flex:1;">
      ${safeLogo ? `<img src="${safeLogo}" alt="Logo" style="max-height:48px;max-width:130px;object-fit:contain;flex-shrink:0;" />` : ''}
      <div style="min-width:0;">
        <div style="font-size:17px;font-weight:800;color:#0f172a;line-height:1.15;">${escapeBrandingHtml(options.companyName)}</div>
        ${options.subtitle ? `<div style="font-size:9pt;color:#475569;margin-top:2px;">${escapeBrandingHtml(options.subtitle)}</div>` : ''}
        ${options.gstin ? `<div style="font-size:8pt;color:#475569;font-family:monospace;margin-top:2px;">GSTIN: ${escapeBrandingHtml(options.gstin)}</div>` : ''}
        ${options.addressLine ? `<div style="font-size:8pt;color:#64748b;margin-top:1px;">${escapeBrandingHtml(options.addressLine)}</div>` : ''}
        ${options.contact ? `<div style="font-size:8pt;color:#64748b;margin-top:1px;">${escapeBrandingHtml(options.contact)}</div>` : ''}
      </div>
    </div>
    <div style="text-align:right;flex-shrink:0;">${options.rightMetaHtml}</div>
  </div>`;
}

export function buildPdfDocumentFooterHtml(options: {
  leftText: string;
  rightText?: string | null;
  fullFooterDataUrl?: string | null;
  showFooterBanner?: boolean;
}): string {
  const safeFooter =
    options.showFooterBanner !== false && isSafeImageDataUrl(options.fullFooterDataUrl)
      ? options.fullFooterDataUrl
      : null;

  const bannerHtml = safeFooter
    ? `<div style="width:100%;border-top:1px solid #cbd5e1;padding-top:3px;margin-bottom:3px;text-align:center;">
        <img src="${safeFooter}" alt="Full footer banner" style="width:100%;max-height:16mm;object-fit:contain;display:block;margin:0 auto;" />
      </div>`
    : '';

  return `<div style="width:100%;box-sizing:border-box;margin:0 8mm;font-family:Arial,Helvetica,sans-serif;font-size:8pt;color:#64748b;">
    ${bannerHtml}
    <div style="width:100%;display:flex;justify-content:space-between;align-items:center;border-top:${safeFooter ? 'none' : '1px solid #cbd5e1'};padding-top:3px;">
      <span>${escapeBrandingHtml(options.leftText)}</span>
      <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
      ${options.rightText ? `<span>${escapeBrandingHtml(options.rightText)}</span>` : ''}
    </div>
  </div>`;
}

export const buildPdfSignatoryBlockHtml = buildAuthorizedSignatoryBlock;

export function buildAuthorizedSignatoryBlock(options: {
  companyName?: string | null;
  signatoryName?: string | null;
  roleLabel?: string;
  signatureDataUrl?: string | null;
  stampDataUrl?: string | null;
  showSignatureAndStamp?: boolean;
  align?: 'left' | 'right' | 'center';
  compact?: boolean;
}): string {
  const esc = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  const align = options.align ?? 'right';
  const showVisuals = options.showSignatureAndStamp !== false;
  const sig = showVisuals && isSafeImageDataUrl(options.signatureDataUrl) ? options.signatureDataUrl : null;
  const stamp = showVisuals && isSafeImageDataUrl(options.stampDataUrl) ? options.stampDataUrl : null;
  const justify = align === 'left' ? 'flex-start' : align === 'center' ? 'center' : 'flex-end';
  const visualsHtml =
    sig || stamp
      ? `<div style="display:flex;align-items:flex-end;justify-content:${justify};gap:10px;margin:6px 0 4px;">${
          stamp
            ? `<img src="${stamp}" alt="Company Stamp" style="max-height:${options.compact ? '48px' : '62px'};max-width:${options.compact ? '68px' : '86px'};object-fit:contain;" />`
            : ''
        }${
          sig
            ? `<img src="${sig}" alt="Authorized Signature" style="max-height:${options.compact ? '42px' : '54px'};max-width:${options.compact ? '120px' : '150px'};object-fit:contain;" />`
            : ''
        }</div>`
      : `<div style="height:${options.compact ? '22px' : '28px'};"></div>`;

  const companyLine = options.companyName
    ? `<div>For ${esc(options.companyName)}</div>`
    : '';
  const signatoryLine = options.signatoryName
    ? `<div style="font-weight:700;margin-top:2px;">${esc(options.signatoryName)}</div>`
    : '';
  const roleLine = `<div style="color:#475569;">${esc(options.roleLabel ?? 'Authorized Signatory')}</div>`;

  return `<div class="authorized-signatory-block" style="break-inside:avoid;page-break-inside:avoid;text-align:${align};">${companyLine}${visualsHtml}${signatoryLine}${roleLine}</div>`;
}

export async function readBrandingImageAsDataUrl(filePath: string): Promise<string | undefined> {
  try {
    const info = await stat(filePath);
    if (!info.isFile() || info.size > 5 * 1_024 * 1_024) return undefined;
    const bytes = await readFile(filePath);
    const isPng =
      bytes.length >= 8 &&
      bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isJpeg =
      bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    const isWebp =
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!isPng && !isJpeg && !isWebp) return undefined;
    const mime = isPng ? 'png' : isJpeg ? 'jpeg' : 'webp';
    return `data:image/${mime};base64,${bytes.toString('base64')}`;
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

  let fullLetterheadDataUrl: string | undefined;
  let fullFooterDataUrl: string | undefined;
  let brochureDataUrl: string | undefined;
  let logoDataUrl: string | undefined;
  let signatureDataUrl: string | undefined;
  let stampDataUrl: string | undefined;
  if (settingsRow?.fullLetterheadStorageName) {
    fullLetterheadDataUrl = await readBrandingImageAsDataUrl(
      resolvePrivateFile(settingsRow.fullLetterheadStorageName),
    );
  }
  if (settingsRow?.fullFooterStorageName) {
    fullFooterDataUrl = await readBrandingImageAsDataUrl(
      resolvePrivateFile(settingsRow.fullFooterStorageName),
    );
  }
  if (settingsRow?.brochureStorageName) {
    brochureDataUrl = await readBrandingImageAsDataUrl(
      resolvePrivateFile(settingsRow.brochureStorageName),
    );
  }
  if (settingsRow?.logoStorageName) {
    logoDataUrl = await readBrandingImageAsDataUrl(
      resolvePrivateFile(settingsRow.logoStorageName),
    );
  }
  if (!logoDataUrl && env.PDF_LOGO_PATH) {
    logoDataUrl = await readBrandingImageAsDataUrl(env.PDF_LOGO_PATH);
  }
  if (settingsRow?.signatureStorageName) {
    signatureDataUrl = await readBrandingImageAsDataUrl(
      resolvePrivateFile(settingsRow.signatureStorageName),
    );
  }
  if (settingsRow?.stampStorageName) {
    stampDataUrl = await readBrandingImageAsDataUrl(
      resolvePrivateFile(settingsRow.stampStorageName),
    );
  }

  const hasExplicitSummaryCover = Boolean(
    settingsRow?.quotationSettingsJsonb &&
      typeof settingsRow.quotationSettingsJsonb === 'object' &&
      typeof (settingsRow.quotationSettingsJsonb as Record<string, unknown>).showSummaryCover ===
        'boolean',
  );
  const quotationSettings = resolveCompanyQuotationSettings(settingsRow?.quotationSettingsJsonb, {
    hasFullLetterhead: Boolean(settingsRow?.fullLetterheadStorageName),
    hasBrochure: Boolean(settingsRow?.brochureStorageName),
  });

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
    fullLetterheadStorageName: settingsRow?.fullLetterheadStorageName ?? null,
    fullFooterStorageName: settingsRow?.fullFooterStorageName ?? null,
    brochureStorageName: settingsRow?.brochureStorageName ?? null,
    logoStorageName: settingsRow?.logoStorageName ?? null,
    signatureStorageName: settingsRow?.signatureStorageName ?? null,
    stampStorageName: settingsRow?.stampStorageName ?? null,
    fullLetterheadDataUrl,
    fullFooterDataUrl,
    brochureDataUrl,
    logoDataUrl,
    signatureDataUrl,
    stampDataUrl,
    hasExplicitSummaryCover,
    quotationSettings,
  };
}
