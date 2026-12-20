import {
  hasActiveFooterBanner,
  resolveCompanyCommercialBranding,
} from './commercialBranding.js';
import { printPdf } from './pdfBrowser.js';
import {
  buildSupplierReturnHtml,
  supplierReturnFooter,
  type PdfSupplierReturn,
} from './supplierReturn.template.js';

export const rtvPdfTemplateVersion = 'rtv-challan-v1';

export async function renderSupplierReturnPdf(
  rtv: PdfSupplierReturn,
  companyId?: string,
) {
  let enriched = rtv;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    const contact = [branding.contactPhone, branding.contactEmail].filter(Boolean).join(' | ');
    enriched = {
      ...rtv,
      companyName: branding.companyName || rtv.companyName,
      companyAddress: rtv.companyAddress ?? branding.addressLine,
      companyGstin: rtv.companyGstin ?? branding.gstin,
      companyContact: rtv.companyContact ?? (contact || null),
      headerMode: rtv.headerMode ?? branding.quotationSettings.headerMode,
      sectionBandColor: rtv.sectionBandColor ?? branding.quotationSettings.sectionBandColor,
      fullLetterheadDataUrl: rtv.fullLetterheadDataUrl ?? branding.fullLetterheadDataUrl,
      fullFooterDataUrl: rtv.fullFooterDataUrl ?? branding.fullFooterDataUrl,
      showFooterBanner: rtv.showFooterBanner ?? branding.quotationSettings.showFooterBanner,
      logoDataUrl: rtv.logoDataUrl ?? branding.logoDataUrl,
      signatureDataUrl: rtv.signatureDataUrl ?? branding.signatureDataUrl,
      stampDataUrl: rtv.stampDataUrl ?? branding.stampDataUrl,
      showSignatureAndStamp:
        rtv.showSignatureAndStamp ??
        branding.quotationSettings.pdfColumns.showSignatureAndStamp,
    };
  }
  const html = buildSupplierReturnHtml(enriched);
  return printPdf(html, supplierReturnFooter(enriched), {
    hasFooterBanner: hasActiveFooterBanner(enriched.fullFooterDataUrl, enriched.showFooterBanner),
  });
}
