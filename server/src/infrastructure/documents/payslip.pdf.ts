import { resolveCompanyCommercialBranding } from './commercialBranding.js';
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
    enriched = {
      ...doc,
      companyName: branding.companyName || doc.companyName,
      companyLegalName: doc.companyLegalName ?? branding.legalName ?? branding.companyName,
      companyAddress: doc.companyAddress ?? branding.addressLine,
      logoDataUrl: doc.logoDataUrl ?? branding.logoDataUrl,
      isProductionCommercialEnabled:
        doc.isProductionCommercialEnabled ?? branding.isProductionCommercialEnabled,
    };
  }
  const html = buildPayslipHtml(enriched);
  return printPdf(html, payslipFooter(enriched));
}
