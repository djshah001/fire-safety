import { resolveCompanyCommercialBranding } from './commercialBranding.js';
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
      logoDataUrl: invoice.logoDataUrl ?? branding.logoDataUrl,
      isProductionCommercialEnabled:
        invoice.isProductionCommercialEnabled ?? branding.isProductionCommercialEnabled,
    };
  }
  const html = buildInvoiceHtml(enriched);
  return printPdf(html, invoiceFooter(enriched));
}

export async function renderCreditNotePdf(creditNote: PdfCreditNote, companyId?: string) {
  let enriched = creditNote;
  if (companyId) {
    const branding = await resolveCompanyCommercialBranding(companyId);
    enriched = {
      ...creditNote,
      companyName: branding.companyName || creditNote.companyName,
      companyGstin: creditNote.companyGstin ?? branding.gstin,
      companyAddress: creditNote.companyAddress ?? branding.addressLine,
      logoDataUrl: creditNote.logoDataUrl ?? branding.logoDataUrl,
      isProductionCommercialEnabled:
        creditNote.isProductionCommercialEnabled ?? branding.isProductionCommercialEnabled,
    };
  }
  const html = buildCreditNoteHtml(enriched);
  return printPdf(html, creditNoteFooter(enriched));
}
