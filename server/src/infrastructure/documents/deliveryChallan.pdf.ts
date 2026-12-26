import {
  hasActiveFooterBanner,
  resolveCompanyCommercialBranding,
} from "./commercialBranding.js";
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
    const contact = [branding.contactPhone, branding.contactEmail].filter(Boolean).join(" | ");
    enriched = {
      ...dc,
      companyName: branding.companyName || dc.companyName,
      companyLegalName: dc.companyLegalName ?? branding.legalName ?? branding.companyName ?? dc.companyName,
      companyAddress: dc.companyAddress ?? branding.addressLine,
      companyGstin: dc.companyGstin ?? branding.gstin,
      companyContact: dc.companyContact ?? (contact || null),
      headerMode: dc.headerMode ?? branding.quotationSettings.headerMode,
      sectionBandColor: dc.sectionBandColor ?? branding.quotationSettings.sectionBandColor,
      fullLetterheadDataUrl: dc.fullLetterheadDataUrl ?? branding.fullLetterheadDataUrl,
      fullFooterDataUrl: dc.fullFooterDataUrl ?? branding.fullFooterDataUrl,
      showFooterBanner: dc.showFooterBanner ?? branding.quotationSettings.showFooterBanner,
      logoDataUrl: dc.logoDataUrl ?? branding.logoDataUrl,
      signatureDataUrl: dc.signatureDataUrl ?? branding.signatureDataUrl,
      stampDataUrl: dc.stampDataUrl ?? branding.stampDataUrl,
      showSignatureAndStamp:
        dc.showSignatureAndStamp ?? branding.quotationSettings.pdfColumns.showSignatureAndStamp,
    };
  }
  const html = buildDeliveryChallanHtml(enriched);
  return printPdf(html, deliveryChallanFooter(enriched), {
    hasFooterBanner: hasActiveFooterBanner(enriched.fullFooterDataUrl, enriched.showFooterBanner),
    format: "A5",
  });
}
