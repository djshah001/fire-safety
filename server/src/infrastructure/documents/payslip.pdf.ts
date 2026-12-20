import {
  hasActiveFooterBanner,
  resolveCompanyCommercialBranding,
} from './commercialBranding.js';
import { printPdf } from './pdfBrowser.js';
import {
  buildPayslipHtml,
  payslipFooter,
  type PdfPayslip,
} from './payslip.template.js';

export const payslipPdfTemplateVersion = 'hr-payslip-v1';

export async function renderPayslipPdf(doc: PdfPayslip, companyId?: string) {
  let enriched = doc;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    const contact = [branding.contactPhone, branding.contactEmail].filter(Boolean).join(' | ');
    enriched = {
      ...doc,
      companyName: branding.companyName || doc.companyName,
      companyLegalName: doc.companyLegalName ?? branding.legalName ?? branding.companyName,
      companyAddress: doc.companyAddress ?? branding.addressLine,
      companyGstin: doc.companyGstin ?? branding.gstin,
      companyContact: doc.companyContact ?? (contact || null),
      headerMode: doc.headerMode ?? branding.quotationSettings.headerMode,
      sectionBandColor: doc.sectionBandColor ?? branding.quotationSettings.sectionBandColor,
      fullLetterheadDataUrl: doc.fullLetterheadDataUrl ?? branding.fullLetterheadDataUrl,
      fullFooterDataUrl: doc.fullFooterDataUrl ?? branding.fullFooterDataUrl,
      showFooterBanner: doc.showFooterBanner ?? branding.quotationSettings.showFooterBanner,
      logoDataUrl: doc.logoDataUrl ?? branding.logoDataUrl,
      signatureDataUrl: doc.signatureDataUrl ?? branding.signatureDataUrl,
      stampDataUrl: doc.stampDataUrl ?? branding.stampDataUrl,
      isProductionCommercialEnabled:
        doc.isProductionCommercialEnabled ?? branding.isProductionCommercialEnabled,
    };
  }
  const html = buildPayslipHtml(enriched);
  return printPdf(html, payslipFooter(enriched), {
    hasFooterBanner: hasActiveFooterBanner(enriched.fullFooterDataUrl, enriched.showFooterBanner),
  });
}
