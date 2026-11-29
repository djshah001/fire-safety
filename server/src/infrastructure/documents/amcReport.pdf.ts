import { printPdf } from './pdfBrowser.js';
import {
  amcReportFooter,
  buildAmcReportHtml,
  type PdfAmcVisitReport,
} from './amcReport.template.js';

export const amcReportPdfTemplateVersion = 'amc-service-report-demo-v1';

export async function renderAmcServiceReportPdf(report: PdfAmcVisitReport) {
  const html = buildAmcReportHtml(report);
  return printPdf(html, amcReportFooter(report));
}
