import {
  hasActiveFooterBanner,
  resolveCompanyCommercialBranding,
} from './commercialBranding.js';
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
    const contact = [branding.contactPhone, branding.contactEmail].filter(Boolean).join(' | ');
    enriched = {
      ...report,
      companyName: branding.companyName || report.companyName,
      companyGstin: report.companyGstin ?? branding.gstin,
      companyAddress: report.companyAddress ?? branding.addressLine,
      companyContact: report.companyContact ?? (contact || null),
      headerMode: report.headerMode ?? branding.quotationSettings.headerMode,
      sectionBandColor: report.sectionBandColor ?? branding.quotationSettings.sectionBandColor,
      fullLetterheadDataUrl: report.fullLetterheadDataUrl ?? branding.fullLetterheadDataUrl,
      fullFooterDataUrl: report.fullFooterDataUrl ?? branding.fullFooterDataUrl,
      showFooterBanner: report.showFooterBanner ?? branding.quotationSettings.showFooterBanner,
      logoDataUrl: report.logoDataUrl ?? branding.logoDataUrl,
      signatureDataUrl: report.signatureDataUrl ?? branding.signatureDataUrl,
      stampDataUrl: report.stampDataUrl ?? branding.stampDataUrl,
      showSignatureAndStamp:
        report.showSignatureAndStamp ?? branding.quotationSettings.pdfColumns.showSignatureAndStamp,
      isProductionCommercialEnabled:
        report.isProductionCommercialEnabled ?? branding.isProductionCommercialEnabled,
    };
  }
  const html = buildAmcReportHtml(enriched);
  return printPdf(html, amcReportFooter(enriched), {
    hasFooterBanner: hasActiveFooterBanner(enriched.fullFooterDataUrl, enriched.showFooterBanner),
  });
}
