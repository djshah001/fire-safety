import type { PdfHeaderMode } from '@fire-safety/shared/pdf-templates';
import {
  buildAuthorizedSignatoryBlock,
  buildPdfDocumentFooterHtml,
  buildPdfDocumentHeaderHtml,
  hasActiveFooterBanner,
} from './commercialBranding.js';
import { escapeHtml } from './purchaseOrder.template.js';

export type PdfInvoice = {
  invoiceNumber: string;
  status: string;
  invoiceDate: string;
  dueDate: string;
  currency: string;
  companyName: string;
  companyGstin?: string | null;
  companyAddress?: string | null;
  companyContact?: string | null;
  bankDetails?: string | null;
  headerMode?: PdfHeaderMode;
  sectionBandColor?: string | null;
  fullLetterheadDataUrl?: string;
  fullFooterDataUrl?: string;
  showFooterBanner?: boolean;
  logoDataUrl?: string;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  showSignatureAndStamp?: boolean;
  isProductionCommercialEnabled?: boolean;
  projectNumber: string;
  projectTitle: string;
  customer: {
    displayName: string;
    legalName?: string | null;
    gstin?: string | null;
    billingAddress?: string | null;
  };
  milestoneLabel?: string | null;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  retentionAmount: string;
  roundingAdjustment: string;
  grandTotal: string;
  notes?: string | null;
  taxBreakdown: Array<{
    label: string;
    ratePercent: string;
    taxableAmount: string;
    taxAmount: string;
  }>;
  lines: Array<{
    lineNumber: number;
    description: string;
    hsnSacCode?: string | null;
    quantity: string;
    unitSymbol: string;
    unitRate: string;
    taxPercent: string;
    taxAmount: string;
    lineTotal: string;
  }>;
};

export type PdfCreditNote = {
  creditNoteNumber: string;
  status: string;
  creditDate: string;
  invoiceNumber: string;
  companyName: string;
  companyGstin?: string | null;
  companyAddress?: string | null;
  companyContact?: string | null;
  headerMode?: PdfHeaderMode;
  sectionBandColor?: string | null;
  fullLetterheadDataUrl?: string;
  fullFooterDataUrl?: string;
  showFooterBanner?: boolean;
  logoDataUrl?: string;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  showSignatureAndStamp?: boolean;
  isProductionCommercialEnabled?: boolean;
  projectNumber: string;
  projectTitle: string;
  customerName: string;
  customerGstin?: string | null;
  reason: string;
  currency: string;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
};

function formatAmount(value: string) {
  const num = Number(value);
  return Number.isNaN(num)
    ? value
    : num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function invoiceFooter(invoice: PdfInvoice) {
  const rightTag = invoice.isProductionCommercialEnabled
    ? `${invoice.companyName}${invoice.companyGstin ? ` · GSTIN: ${invoice.companyGstin}` : ''}`
    : 'PROVISIONAL DEMO COMMERCIAL OUTPUT';
  return buildPdfDocumentFooterHtml({
    leftText: `${invoice.invoiceNumber} · ${rightTag}`,
    fullFooterDataUrl: invoice.fullFooterDataUrl,
    showFooterBanner: invoice.showFooterBanner,
  });
}

export function buildInvoiceHtml(invoice: PdfInvoice) {
  const footerActive = hasActiveFooterBanner(invoice.fullFooterDataUrl, invoice.showFooterBanner);
  const rows = invoice.lines
    .map(
      (line) => `
      <tr>
        <td style="text-align:center;">${line.lineNumber}</td>
        <td>
          <div style="font-weight:600;color:#0f172a;">${escapeHtml(line.description)}</div>
          ${line.hsnSacCode ? `<div style="font-size:10px;color:#64748b;font-family:monospace;">HSN/SAC: ${escapeHtml(line.hsnSacCode)}</div>` : ''}
        </td>
        <td style="text-align:right;font-family:monospace;">${formatAmount(line.quantity)}</td>
        <td style="text-align:center;font-size:11px;text-transform:uppercase;">${escapeHtml(line.unitSymbol)}</td>
        <td style="text-align:right;font-family:monospace;">${formatAmount(line.unitRate)}</td>
        <td style="text-align:right;font-family:monospace;">${line.taxPercent}%</td>
        <td style="text-align:right;font-family:monospace;font-weight:600;">${formatAmount(line.lineTotal)}</td>
      </tr>`,
    )
    .join('');

  const taxRows = invoice.taxBreakdown
    .map(
      (t) => `<tr><td style="color:#475569;">${escapeHtml(t.label)} (${t.ratePercent}%)</td><td style="text-align:right;font-family:monospace;">${escapeHtml(invoice.currency)} ${formatAmount(t.taxAmount)}</td></tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(invoice.invoiceNumber)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm 14mm ${footerActive ? '28mm' : '16mm'} 14mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; font-size: 12px; }
  .banner { background: #fffbeb; border: 1px solid #f59e0b; color: #92400e; padding: 6px 10px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 14px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #be123c; padding-bottom: 12px; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
  .box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc; }
  table.lines { width: 100%; border-collapse: collapse; margin-top: 8px; }
  table.lines th { background: #1e293b; color: #ffffff; text-align: left; padding: 7px 8px; font-size: 11px; text-transform: uppercase; }
  table.lines td { border-bottom: 1px solid #e2e8f0; padding: 7px 8px; vertical-align: top; }
  table.totals { width: 320px; margin-left: auto; margin-top: 16px; border-collapse: collapse; }
  table.totals td { padding: 4px 6px; font-size: 12px; }
  .grand { border-top: 2px solid #0f172a; font-weight: 700; font-size: 14px; padding-top: 6px; }
</style>
</head>
<body>
  ${invoice.isProductionCommercialEnabled ? '' : '<div class="banner">Provisional / Demo Invoice — Official company statutory series &amp; tax template settings pending</div>'}
  ${buildPdfDocumentHeaderHtml({
    companyName: invoice.companyName,
    subtitle: 'Customer Tax Invoice / Commercial Demand',
    addressLine: invoice.companyAddress,
    gstin: invoice.companyGstin,
    contact: invoice.companyContact,
    accentColor: invoice.sectionBandColor || '#be123c',
    headerMode: invoice.headerMode,
    fullLetterheadDataUrl: invoice.fullLetterheadDataUrl,
    logoDataUrl: invoice.logoDataUrl,
    rightMetaHtml: `
      <div style="font-size:16px;font-weight:700;font-family:monospace;">${escapeHtml(invoice.invoiceNumber)}</div>
      <div style="font-size:11px;color:#475569;margin-top:2px;">Status: ${escapeHtml(invoice.status.toUpperCase())}</div>
      <div style="font-size:11px;color:#475569;">Date: ${escapeHtml(invoice.invoiceDate)} · Due: ${escapeHtml(invoice.dueDate)}</div>
    `,
  })}
  <div class="grid">
    <div class="box">
      <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:4px;">Bill To</div>
      <div style="font-weight:700;">${escapeHtml(invoice.customer.legalName || invoice.customer.displayName)}</div>
      ${invoice.customer.gstin ? `<div style="font-size:11px;font-family:monospace;">GSTIN: ${escapeHtml(invoice.customer.gstin)}</div>` : ''}
      ${invoice.customer.billingAddress ? `<div style="font-size:11px;color:#475569;margin-top:3px;">${escapeHtml(invoice.customer.billingAddress)}</div>` : ''}
    </div>
    <div class="box">
      <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:4px;">Project Reference</div>
      <div style="font-weight:700;">${escapeHtml(invoice.projectNumber)} — ${escapeHtml(invoice.projectTitle)}</div>
      ${invoice.milestoneLabel ? `<div style="font-size:11px;color:#475569;margin-top:3px;">Milestone: ${escapeHtml(invoice.milestoneLabel)}</div>` : ''}
      <div style="font-size:11px;color:#475569;margin-top:3px;">Currency: ${escapeHtml(invoice.currency)}</div>
    </div>
  </div>
  <table class="lines">
    <thead>
      <tr>
        <th style="width:36px;text-align:center;">#</th>
        <th>Description / HSN-SAC</th>
        <th style="width:76px;text-align:right;">Qty</th>
        <th style="width:52px;text-align:center;">Unit</th>
        <th style="width:92px;text-align:right;">Rate</th>
        <th style="width:62px;text-align:right;">Tax %</th>
        <th style="width:104px;text-align:right;">Line Total</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <table class="totals">
    <tr><td style="color:#475569;">Subtotal</td><td style="text-align:right;font-family:monospace;">${escapeHtml(invoice.currency)} ${formatAmount(invoice.subtotal)}</td></tr>
    ${Number(invoice.discountAmount) > 0 ? `<tr><td style="color:#475569;">Discount</td><td style="text-align:right;font-family:monospace;">-${escapeHtml(invoice.currency)} ${formatAmount(invoice.discountAmount)}</td></tr>` : ''}
    ${taxRows}
    <tr><td style="color:#475569;">Tax Total</td><td style="text-align:right;font-family:monospace;">${escapeHtml(invoice.currency)} ${formatAmount(invoice.taxAmount)}</td></tr>
    ${Number(invoice.retentionAmount) > 0 ? `<tr><td style="color:#475569;">Retention Withheld (Memo)</td><td style="text-align:right;font-family:monospace;">${escapeHtml(invoice.currency)} ${formatAmount(invoice.retentionAmount)}</td></tr>` : ''}
    ${Number(invoice.roundingAdjustment) !== 0 ? `<tr><td style="color:#475569;">Rounding</td><td style="text-align:right;font-family:monospace;">${escapeHtml(invoice.currency)} ${formatAmount(invoice.roundingAdjustment)}</td></tr>` : ''}
    <tr class="grand"><td>Grand Total</td><td style="text-align:right;font-family:monospace;">${escapeHtml(invoice.currency)} ${formatAmount(invoice.grandTotal)}</td></tr>
  </table>
  ${invoice.bankDetails ? `<div style="margin-top:12px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:4px;font-size:11px;background:#f8fafc;"><strong>Bank Details:</strong> ${escapeHtml(invoice.bankDetails)}</div>` : ''}
  ${invoice.notes ? `<div style="margin-top:16px;padding:8px 10px;border:1px solid #e2e8f0;border-radius:4px;font-size:11px;"><strong>Notes:</strong> ${escapeHtml(invoice.notes)}</div>` : ''}
  <div style="margin-top:24px;display:flex;justify-content:flex-end;font-size:11px;">
    ${buildAuthorizedSignatoryBlock({
      companyName: invoice.companyName,
      signatureDataUrl: invoice.signatureDataUrl,
      stampDataUrl: invoice.stampDataUrl,
      showSignatureAndStamp: invoice.showSignatureAndStamp,
      align: 'right',
    })}
  </div>
</body>
</html>`;
}

export function creditNoteFooter(cn: PdfCreditNote) {
  const rightTag = cn.isProductionCommercialEnabled
    ? `${cn.companyName}${cn.companyGstin ? ` · GSTIN: ${cn.companyGstin}` : ''}`
    : 'PROVISIONAL DEMO CREDIT NOTE';
  return buildPdfDocumentFooterHtml({
    leftText: `${cn.creditNoteNumber} · ${rightTag}`,
    fullFooterDataUrl: cn.fullFooterDataUrl,
    showFooterBanner: cn.showFooterBanner,
  });
}

export function buildCreditNoteHtml(cn: PdfCreditNote) {
  const footerActive = hasActiveFooterBanner(cn.fullFooterDataUrl, cn.showFooterBanner);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(cn.creditNoteNumber)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm 14mm ${footerActive ? '28mm' : '16mm'} 14mm; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; font-size: 12px; }
  .banner { background: #fffbeb; border: 1px solid #f59e0b; color: #92400e; padding: 6px 10px; font-size: 10px; font-weight: 700; text-transform: uppercase; margin-bottom: 14px; }
  .header { display: flex; justify-content: space-between; border-bottom: 2px solid #be123c; padding-bottom: 12px; margin-bottom: 16px; }
  .box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 12px; background: #f8fafc; margin-bottom: 14px; }
  table { width: 320px; margin-left: auto; border-collapse: collapse; margin-top: 12px; }
  td { padding: 5px 6px; }
  .total { border-top: 2px solid #0f172a; font-weight: 700; font-size: 14px; }
</style>
</head>
<body>
  ${cn.isProductionCommercialEnabled ? '' : '<div class="banner">Provisional / Demo Credit Note — Immutable adjustment against issued invoice</div>'}
  ${buildPdfDocumentHeaderHtml({
    companyName: cn.companyName,
    subtitle: 'Customer Credit Note',
    addressLine: cn.companyAddress,
    gstin: cn.companyGstin,
    contact: cn.companyContact,
    accentColor: cn.sectionBandColor || '#be123c',
    headerMode: cn.headerMode,
    fullLetterheadDataUrl: cn.fullLetterheadDataUrl,
    logoDataUrl: cn.logoDataUrl,
    rightMetaHtml: `
      <div style="font-size:16px;font-weight:700;font-family:monospace;">${escapeHtml(cn.creditNoteNumber)}</div>
      <div style="font-size:11px;color:#475569;">Date: ${escapeHtml(cn.creditDate)} · Status: ${escapeHtml(cn.status.toUpperCase())}</div>
      <div style="font-size:11px;color:#475569;">Against Invoice: ${escapeHtml(cn.invoiceNumber)}</div>
    `,
  })}
  <div class="box">
    <div><strong>Customer:</strong> ${escapeHtml(cn.customerName)}${cn.customerGstin ? ` (GSTIN: ${escapeHtml(cn.customerGstin)})` : ''}</div>
    <div style="margin-top:4px;"><strong>Project:</strong> ${escapeHtml(cn.projectNumber)} — ${escapeHtml(cn.projectTitle)}</div>
    <div style="margin-top:6px;"><strong>Reason:</strong> ${escapeHtml(cn.reason)}</div>
  </div>
  <table>
    <tr><td>Credit Subtotal</td><td style="text-align:right;font-family:monospace;">${escapeHtml(cn.currency)} ${formatAmount(cn.subtotal)}</td></tr>
    <tr><td>Tax Adjustment</td><td style="text-align:right;font-family:monospace;">${escapeHtml(cn.currency)} ${formatAmount(cn.taxAmount)}</td></tr>
    <tr class="total"><td>Total Credit Amount</td><td style="text-align:right;font-family:monospace;">${escapeHtml(cn.currency)} ${formatAmount(cn.totalAmount)}</td></tr>
  </table>
  <div style="margin-top:28px;display:flex;justify-content:flex-end;font-size:11px;">
    ${buildAuthorizedSignatoryBlock({
      companyName: cn.companyName,
      signatureDataUrl: cn.signatureDataUrl,
      stampDataUrl: cn.stampDataUrl,
      showSignatureAndStamp: cn.showSignatureAndStamp,
      align: 'right',
    })}
  </div>
</body>
</html>`;
}
