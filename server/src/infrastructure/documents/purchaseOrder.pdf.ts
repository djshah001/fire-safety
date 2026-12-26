import {
  hasActiveFooterBanner,
  resolveCompanyCommercialBranding,
} from './commercialBranding.js';
import { printPdf } from './pdfBrowser.js';
import {
  buildPurchaseOrderHtml,
  purchaseOrderFooter,
  type PdfPurchaseOrder,
} from './purchaseOrder.template.js';

export const poPdfTemplateVersion = 'po-commercial-v1';

export async function renderPurchaseOrderPdf(
  po: PdfPurchaseOrder,
  logoDataUrl?: string,
  companyId?: string,
) {
  let resolvedLogo = logoDataUrl ?? po.logoDataUrl;
  let enriched = po;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    resolvedLogo = resolvedLogo ?? branding.logoDataUrl;
    const contact = [branding.contactPhone, branding.contactEmail].filter(Boolean).join(' | ');
    enriched = {
      ...po,
      companyName: branding.companyName || po.companyName,
      companyLegalName: po.companyLegalName ?? branding.legalName ?? branding.companyName ?? po.companyName,
      companyTagline: po.companyTagline ?? branding.tagline,
      companyGstin: po.companyGstin ?? branding.gstin,
      companyContact: po.companyContact ?? (contact || null),
      billingAddress: po.billingAddress || branding.addressLine,
      headerMode: po.headerMode ?? branding.quotationSettings.headerMode,
      sectionBandColor: po.sectionBandColor ?? branding.quotationSettings.sectionBandColor,
      fullLetterheadDataUrl: po.fullLetterheadDataUrl ?? branding.fullLetterheadDataUrl,
      fullFooterDataUrl: po.fullFooterDataUrl ?? branding.fullFooterDataUrl,
      showFooterBanner: po.showFooterBanner ?? branding.quotationSettings.showFooterBanner,
      logoDataUrl: resolvedLogo,
      signatureDataUrl: po.signatureDataUrl ?? branding.signatureDataUrl,
      stampDataUrl: po.stampDataUrl ?? branding.stampDataUrl,
      showSignatureAndStamp:
        po.showSignatureAndStamp ?? branding.quotationSettings.pdfColumns.showSignatureAndStamp,
    };
  }
  const html = buildPurchaseOrderHtml(enriched, resolvedLogo);
  return printPdf(html, purchaseOrderFooter(enriched), {
    hasFooterBanner: hasActiveFooterBanner(enriched.fullFooterDataUrl, enriched.showFooterBanner),
  });
}
