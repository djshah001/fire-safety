import { resolveCompanyCommercialBranding } from './commercialBranding.js';
import { printPdf } from './pdfBrowser.js';
import {
  amcReportFooter,
  buildAmcReportHtml,
  type PdfAmcVisitReport,
} from './amcReport.template.js';

export const amcReportPdfTemplateVersion = 'amc-service-report-v2';

export async function renderAmcServiceReportPdf(report: PdfAmcVisitReport, companyId?: string) {
  let enriched = report;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    enriched = {
      ...report,
      companyName: branding.companyName || report.companyName,
      companyGstin: report.companyGstin ?? branding.gstin,
      companyAddress: report.companyAddress ?? branding.addressLine,
      logoDataUrl: report.logoDataUrl ?? branding.logoDataUrl,
      isProductionCommercialEnabled:
        report.isProductionCommercialEnabled ?? branding.isProductionCommercialEnabled,
    };
  }
  const html = buildAmcReportHtml(enriched);
  return printPdf(html, amcReportFooter(enriched));
}
