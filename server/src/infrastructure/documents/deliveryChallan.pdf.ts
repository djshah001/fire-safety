import { resolveCompanyCommercialBranding } from "./commercialBranding.js";
import { printPdf } from "./pdfBrowser.js";
import {
  buildDeliveryChallanHtml,
  deliveryChallanFooter,
  type PdfDeliveryChallan,
} from "./deliveryChallan.template.js";

export const dcPdfTemplateVersion = "dc-dispatch-v1";

export async function renderDeliveryChallanPdf(
  dc: PdfDeliveryChallan,
  companyId?: string,
) {
  let enriched = dc;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    enriched = {
      ...dc,
      companyName: branding.companyName || dc.companyName,
    };
  }
  const html = buildDeliveryChallanHtml(enriched);
  return printPdf(html, deliveryChallanFooter(enriched));
}
