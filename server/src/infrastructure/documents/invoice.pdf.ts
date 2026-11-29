import { printPdf } from './pdfBrowser.js';
import {
  buildCreditNoteHtml,
  buildInvoiceHtml,
  creditNoteFooter,
  invoiceFooter,
  type PdfCreditNote,
  type PdfInvoice,
} from './invoice.template.js';

export const invoicePdfTemplateVersion = 'finance-invoice-demo-v1';

export async function renderInvoicePdf(invoice: PdfInvoice) {
  const html = buildInvoiceHtml(invoice);
  return printPdf(html, invoiceFooter(invoice));
}

export async function renderCreditNotePdf(creditNote: PdfCreditNote) {
  const html = buildCreditNoteHtml(creditNote);
  return printPdf(html, creditNoteFooter(creditNote));
}
