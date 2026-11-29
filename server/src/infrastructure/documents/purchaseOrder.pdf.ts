import { resolveCompanyCommercialBranding } from './commercialBranding.js';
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
  let resolvedLogo = logoDataUrl;
  let enriched = po;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    resolvedLogo = resolvedLogo ?? branding.logoDataUrl;
    enriched = {
      ...po,
      companyName: branding.companyName || po.companyName,
      billingAddress: po.billingAddress || branding.addressLine,
    };
  }
  const html = buildPurchaseOrderHtml(enriched, resolvedLogo);
  return printPdf(html, purchaseOrderFooter(enriched));
}
