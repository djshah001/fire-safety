import {
  hasActiveFooterBanner,
  resolveCompanyCommercialBranding,
} from './commercialBranding.js';
import { printPdf } from './pdfBrowser.js';
import {
  buildCreditNoteHtml,
  buildInvoiceHtml,
  creditNoteFooter,
  invoiceFooter,
  type PdfCreditNote,
  type PdfInvoice,
} from './invoice.template.js';

export const invoicePdfTemplateVersion = 'finance-invoice-v2';

export async function renderInvoicePdf(invoice: PdfInvoice, companyId?: string) {
  let enriched = invoice;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    const contact = [branding.contactPhone, branding.contactEmail].filter(Boolean).join(' | ');
    enriched = {
      ...invoice,
      companyName: branding.companyName || invoice.companyName,
      companyGstin: invoice.companyGstin ?? branding.gstin,
      companyAddress: invoice.companyAddress ?? branding.addressLine,
      companyContact: invoice.companyContact ?? (contact || null),
      bankDetails: invoice.bankDetails ?? branding.bankDetailsText,
      headerMode: invoice.headerMode ?? branding.quotationSettings.headerMode,
      sectionBandColor: invoice.sectionBandColor ?? branding.quotationSettings.sectionBandColor,
      fullLetterheadDataUrl: invoice.fullLetterheadDataUrl ?? branding.fullLetterheadDataUrl,
      fullFooterDataUrl: invoice.fullFooterDataUrl ?? branding.fullFooterDataUrl,
      showFooterBanner: invoice.showFooterBanner ?? branding.quotationSettings.showFooterBanner,
      logoDataUrl: invoice.logoDataUrl ?? branding.logoDataUrl,
      signatureDataUrl: invoice.signatureDataUrl ?? branding.signatureDataUrl,
      stampDataUrl: invoice.stampDataUrl ?? branding.stampDataUrl,
      showSignatureAndStamp:
        invoice.showSignatureAndStamp ??
        branding.quotationSettings.pdfColumns.showSignatureAndStamp,
      isProductionCommercialEnabled:
        invoice.isProductionCommercialEnabled ?? branding.isProductionCommercialEnabled,
    };
  }
  const html = buildInvoiceHtml(enriched);
  return printPdf(html, invoiceFooter(enriched), {
    hasFooterBanner: hasActiveFooterBanner(enriched.fullFooterDataUrl, enriched.showFooterBanner),
  });
}

export async function renderCreditNotePdf(creditNote: PdfCreditNote, companyId?: string) {
  let enriched = creditNote;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    const contact = [branding.contactPhone, branding.contactEmail].filter(Boolean).join(' | ');
    enriched = {
      ...creditNote,
      companyName: branding.companyName || creditNote.companyName,
      companyGstin: creditNote.companyGstin ?? branding.gstin,
      companyAddress: creditNote.companyAddress ?? branding.addressLine,
      companyContact: creditNote.companyContact ?? (contact || null),
      headerMode: creditNote.headerMode ?? branding.quotationSettings.headerMode,
      sectionBandColor: creditNote.sectionBandColor ?? branding.quotationSettings.sectionBandColor,
      fullLetterheadDataUrl: creditNote.fullLetterheadDataUrl ?? branding.fullLetterheadDataUrl,
      fullFooterDataUrl: creditNote.fullFooterDataUrl ?? branding.fullFooterDataUrl,
      showFooterBanner: creditNote.showFooterBanner ?? branding.quotationSettings.showFooterBanner,
      logoDataUrl: creditNote.logoDataUrl ?? branding.logoDataUrl,
      signatureDataUrl: creditNote.signatureDataUrl ?? branding.signatureDataUrl,
      stampDataUrl: creditNote.stampDataUrl ?? branding.stampDataUrl,
      showSignatureAndStamp:
        creditNote.showSignatureAndStamp ??
        branding.quotationSettings.pdfColumns.showSignatureAndStamp,
      isProductionCommercialEnabled:
        creditNote.isProductionCommercialEnabled ?? branding.isProductionCommercialEnabled,
    };
  }
  const html = buildCreditNoteHtml(enriched);
  return printPdf(html, creditNoteFooter(enriched), {
    hasFooterBanner: hasActiveFooterBanner(enriched.fullFooterDataUrl, enriched.showFooterBanner),
  });
}
