import { formatAmountInWords, type PdfHeaderMode } from '@fire-safety/shared/pdf-templates';
import {
  buildPdfDocumentFooterHtml,
  buildPdfDocumentHeaderHtml,
  hasActiveFooterBanner,
  isSafeImageDataUrl,
} from './commercialBranding.js';

export type PdfPurchaseOrder = {
  poNumber: string;
  revisionNumber: number;
  date: string;
  title: string;
  currency: string;
  status: string;
  deliveryMode?: 'direct_to_site' | 'warehouse' | 'mixed';
  companyName: string;
  companyLegalName?: string | null;
  companyTagline?: string | null;
  companyGstin?: string | null;
  companyContact?: string | null;
  headerMode?: PdfHeaderMode;
  sectionBandColor?: string | null;
  fullLetterheadDataUrl?: string;
  fullFooterDataUrl?: string;
  showFooterBanner?: boolean;
  logoDataUrl?: string;
  vendor: {
    name: string;
    code: string;
    contactName?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    gstin?: string | null;
  };
  project: {
    number: string;
    title: string;
  } | null;
  deliveryTerms: string;
  paymentTerms: string;
  deliveryLocation: string;
  deliveryDueDate?: string | null;
  billingAddress?: string | null;
  shippingAddress?: string | null;
  notes?: string | null;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  showSignatureAndStamp?: boolean;
  subtotal: string;
  taxAmount: string;
  grandTotal: string;
  lines: Array<{
    lineNumber: number;
    itemCode: string;
    itemName: string;
    specification: string;
    brandOffered: string;
    model?: string | null;
    unitSymbol: string;
    quantity: string;
    unitRate: string;
    taxPercent: string;
    taxAmount: string;
    lineTotal: string;
    destinationType?: 'warehouse' | 'direct_to_site';
  }>;
};

export function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
}

function formatInr(val: string) {
  const n = Number(val);
  return Number.isNaN(n)
    ? val
    : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatQty(val: string) {
  const n = Number(val);
  if (Number.isNaN(n)) return val;
  if (Number.isInteger(n)) {
    return n.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }
  return n.toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

function formatDisplayDate(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00+05:30`)
    : new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

function isMeaningfulTerm(val?: string | null): val is string {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  return !/^(none|n\/a|na|-|nil)$/i.test(trimmed);
}

export function purchaseOrderFooter(po: PdfPurchaseOrder) {
  return buildPdfDocumentFooterHtml({
    leftText: `PO: ${po.poNumber} (Rev R${po.revisionNumber})`,
    fullFooterDataUrl: po.fullFooterDataUrl,
    showFooterBanner: po.showFooterBanner,
  });
}

export function buildPurchaseOrderHtml(po: PdfPurchaseOrder, logoDataUrl?: string) {
  const footerActive = hasActiveFooterBanner(po.fullFooterDataUrl, po.showFooterBanner);
  const accent = po.sectionBandColor || '#7f1d1d';
  const legalSignatoryName = po.companyLegalName?.trim() || po.companyName;

  const resolvedMode: 'direct_to_site' | 'warehouse' | 'mixed' =
    po.deliveryMode ??
    (po.lines.length > 0 && po.lines.every((l) => l.destinationType === 'direct_to_site')
      ? 'direct_to_site'
      : po.lines.some((l) => l.destinationType === 'direct_to_site')
        ? 'mixed'
        : 'warehouse');

  const deliveryPillLabel =
    resolvedMode === 'direct_to_site'
      ? 'DIRECT TO SITE'
      : resolvedMode === 'mixed'
        ? 'MIXED (SITE + WAREHOUSE)'
        : 'CENTRAL WAREHOUSE';

  const deliveryPillStyle =
    resolvedMode === 'direct_to_site'
      ? 'background:#fef3c7;color:#92400e;border:1px solid #fcd34d;'
      : resolvedMode === 'mixed'
        ? 'background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;'
        : 'background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;';

  const formattedPoDate = formatDisplayDate(po.date);
  const formattedDueDate = formatDisplayDate(po.deliveryDueDate);

  const showSignatoryVisuals = po.showSignatureAndStamp !== false;
  const sigImg = showSignatoryVisuals && isSafeImageDataUrl(po.signatureDataUrl) ? po.signatureDataUrl : null;
  const stampImg = showSignatoryVisuals && isSafeImageDataUrl(po.stampDataUrl) ? po.stampDataUrl : null;

  const statusBadgeStyle =
    po.status === 'issued'
      ? 'background:#dcfce7;color:#15803d;border:1px solid #bbf7d0;'
      : 'background:#fef3c7;color:#b45309;border:1px solid #fde68a;';

  const titleMetaStripHtml = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;">
      <div style="flex:1;min-width:0;">
        <div style="font-size:20px;font-weight:800;color:#7f1d1d;letter-spacing:0.5px;line-height:1.2;">PURCHASE ORDER</div>
        <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <span style="display:inline-block;padding:2.5px 8px;border-radius:4px;font-size:8.5pt;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;${statusBadgeStyle}">
            REVISION R${po.revisionNumber} · ${escapeHtml(po.status.toUpperCase())}
          </span>
          <span style="display:inline-block;padding:2.5px 8px;border-radius:4px;font-size:8.5pt;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;${deliveryPillStyle}">
            ${deliveryPillLabel}
          </span>
        </div>
      </div>
      <div style="text-align:right;white-space:nowrap;line-height:1.5;font-size:9pt;color:#334155;">
        <div>PO No: <strong style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;color:#0f172a;">${escapeHtml(po.poNumber)}</strong></div>
        <div>PO Date: <strong>${escapeHtml(formattedPoDate)}</strong></div>
        ${formattedDueDate ? `<div>Required By: <strong>${escapeHtml(formattedDueDate)}</strong></div>` : ''}
      </div>
    </div>
  `;

  const stackedRightMetaHtml = `
    <div style="text-align:right;white-space:nowrap;line-height:1.5;font-size:9pt;color:#334155;">
      <div style="font-size:18px;font-weight:800;color:#7f1d1d;letter-spacing:0.5px;">PURCHASE ORDER</div>
      <div style="margin-top:4px;">PO No: <strong style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;color:#0f172a;">${escapeHtml(po.poNumber)}</strong></div>
      <div style="margin-top:4px;">
        <span style="display:inline-block;padding:2px 7px;border-radius:4px;font-size:8pt;font-weight:700;text-transform:uppercase;${statusBadgeStyle}">
          REVISION R${po.revisionNumber} · ${escapeHtml(po.status.toUpperCase())}
        </span>
      </div>
      <div style="margin-top:3px;">
        <span style="display:inline-block;padding:2px 7px;border-radius:4px;font-size:8pt;font-weight:700;text-transform:uppercase;${deliveryPillStyle}">
          ${deliveryPillLabel}
        </span>
      </div>
      <div style="margin-top:4px;">PO Date: <strong>${escapeHtml(formattedPoDate)}</strong></div>
      ${formattedDueDate ? `<div>Required By: <strong>${escapeHtml(formattedDueDate)}</strong></div>` : ''}
    </div>
  `;

  const rows = po.lines
    .map(
      (line) => `
    <tr>
      <td class="text-center">${line.lineNumber}</td>
      <td>
        <div style="font-size:11.5px;font-weight:700;color:#0f172a;line-height:1.3;">${escapeHtml(line.itemName)}</div>
        <div style="font-size:9.5px;color:#64748b;margin-top:2px;">
          <span style="display:inline-block;background:#f1f5f9;border-radius:3px;padding:1px 5px;color:#475569;font-weight:600;">
            Make: ${escapeHtml(line.brandOffered)}${line.model ? ` · ${escapeHtml(line.model)}` : ''}
          </span>
          <span style="margin-left:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">Code: ${escapeHtml(line.itemCode)}</span>
        </div>
        ${
          line.specification
            ? `<div style="font-size:10px;color:#334155;line-height:1.4;margin-top:3px;">${escapeHtml(line.specification)}</div>`
            : ''
        }
      </td>
      <td class="text-right font-semibold tabular-nums">${formatQty(line.quantity)}</td>
      <td class="text-center uppercase" style="font-size:9.5px;">${escapeHtml(line.unitSymbol)}</td>
      <td class="text-right font-mono tabular-nums">${formatInr(line.unitRate)}</td>
      <td class="text-right font-mono tabular-nums">${line.taxPercent}%</td>
      <td class="text-right font-mono font-semibold tabular-nums">${formatInr(line.lineTotal)}</td>
    </tr>
  `,
    )
    .join('');

  const clauseItems: Array<{ label: string; text: string }> = [];
  if (isMeaningfulTerm(po.paymentTerms)) {
    clauseItems.push({ label: 'Payment Terms', text: po.paymentTerms });
  }
  if (isMeaningfulTerm(po.deliveryTerms)) {
    clauseItems.push({ label: 'Delivery Terms', text: po.deliveryTerms });
  }
  clauseItems.push({
    label: 'Inspection',
    text: "Goods are subject to site inspection and quality clearance upon delivery. Rejected items will be returned at vendor's cost.",
  });
  if (isMeaningfulTerm(po.notes)) {
    clauseItems.push({ label: 'Special Notes', text: po.notes });
  }

  const grandTotalWords = formatAmountInWords(po.grandTotal, po.currency);

  const deliveryLabel =
    resolvedMode === 'direct_to_site'
      ? `Direct to Site — ${po.shippingAddress || po.deliveryLocation}`
      : resolvedMode === 'mixed'
        ? `Mixed (Site + Warehouse) — ${po.deliveryLocation}`
        : `Central Warehouse — ${po.deliveryLocation}`;

  const vendorContactLine = [po.vendor.phone, po.vendor.email].filter(Boolean).join(' · ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(po.poNumber)} - Purchase Order</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm 12mm ${footerActive ? '28mm' : '16mm'} 12mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 9pt;
      line-height: 1.4;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 0;
    }
    .info-cards {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
      margin-bottom: 14px;
    }
    .info-card {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 10px 12px;
      background: #f8fafc;
      font-size: 8.5pt;
    }
    .info-label {
      font-size: 7.5pt;
      text-transform: uppercase;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #64748b;
      margin-bottom: 4px;
    }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 14px;
      table-layout: fixed;
    }
    .items-table thead {
      display: table-header-group;
    }
    .items-table tr {
      page-break-inside: avoid;
    }
    .items-table th {
      background: #f1f5f9;
      color: #334155;
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 7px 6px;
      border-bottom: 2px solid #cbd5e1;
      font-weight: 700;
      text-align: left;
    }
    .items-table td {
      padding: 7px 6px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
      font-size: 8.5pt;
      word-wrap: break-word;
    }
    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .uppercase { text-transform: uppercase; }
    .font-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .font-semibold { font-weight: 600; }
    .tabular-nums { font-variant-numeric: tabular-nums; }
    .totals-wrap {
      display: flex;
      justify-content: flex-end;
      margin-bottom: 14px;
      page-break-inside: avoid;
    }
    .totals-card {
      width: 310px;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      overflow: hidden;
      background: #ffffff;
    }
    .totals-table {
      width: 100%;
      border-collapse: collapse;
    }
    .totals-table td {
      padding: 6px 10px;
      border-bottom: 1px solid #e2e8f0;
      font-size: 9pt;
    }
    .words-bar {
      padding: 6px 10px;
      background: #f8fafc;
      font-size: 7.8pt;
      color: #475569;
    }
    .terms-box {
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 6px;
      padding: 10px 12px;
      margin-top: 10px;
      font-size: 8pt;
      page-break-inside: avoid;
    }
    .terms-title {
      font-weight: 700;
      color: #1e293b;
      margin-bottom: 4px;
      font-size: 8.5pt;
      text-transform: uppercase;
    }
    .signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 40px;
      margin-top: 32px;
      align-items: end;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .sig-col {
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
    }
    .sig-space {
      min-height: 44px;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      gap: 10px;
      margin-bottom: 6px;
    }
    .sig-rule {
      border-top: 1px dashed #94a3b8;
      padding-top: 6px;
      text-align: center;
      font-size: 8pt;
      color: #334155;
    }
  </style>
</head>
<body>
  ${buildPdfDocumentHeaderHtml({
    companyName: po.companyName,
    subtitle: po.companyTagline || 'Fire Protection Engineers & Contractors',
    addressLine: po.billingAddress,
    gstin: po.companyGstin,
    contact: po.companyContact,
    accentColor: accent,
    headerMode: po.headerMode,
    fullLetterheadDataUrl: po.fullLetterheadDataUrl,
    logoDataUrl: logoDataUrl ?? po.logoDataUrl,
    fullBannerStripHtml: titleMetaStripHtml,
    rightMetaHtml: stackedRightMetaHtml,
  })}

  <div class="info-cards">
    <div class="info-card">
      <div class="info-label">Vendor / Supplier</div>
      <div style="font-size:10pt;font-weight:700;color:#0f172a;">${escapeHtml(po.vendor.name)}</div>
      <div class="font-mono" style="font-size:8pt;color:#64748b;margin-top:1px;">Vendor Code: ${escapeHtml(po.vendor.code)}</div>
      ${po.vendor.contactName ? `<div style="margin-top:3px;">Attn: ${escapeHtml(po.vendor.contactName)}</div>` : ''}
      ${vendorContactLine ? `<div style="color:#475569;">${escapeHtml(vendorContactLine)}</div>` : ''}
      ${po.vendor.address ? `<div style="margin-top:3px;color:#334155;">${escapeHtml(po.vendor.address)}</div>` : ''}
      ${po.vendor.gstin ? `<div class="font-mono" style="margin-top:2px;font-size:8pt;color:#475569;">GSTIN: ${escapeHtml(po.vendor.gstin)}</div>` : ''}
    </div>

    <div class="info-card">
      <div class="info-label">Project &amp; Delivery Destination</div>
      <div style="font-size:10pt;font-weight:700;color:#0f172a;">${escapeHtml(po.project?.title ?? 'General Store Replenishment')}</div>
      <div class="font-mono" style="font-size:8pt;color:#64748b;margin-top:1px;">Project Ref: ${escapeHtml(po.project?.number ?? 'STORE')}</div>
      <div style="margin-top:4px;"><span style="color:#64748b;">Delivery:</span> <strong>${escapeHtml(deliveryLabel)}</strong></div>
      <div style="margin-top:2px;"><span style="color:#64748b;">Subject:</span> ${escapeHtml(po.title)}</div>
    </div>
  </div>

  <table class="items-table">
    <thead>
      <tr>
        <th style="width: 5%; text-align: center;">#</th>
        <th style="width: 47%;">Item Description &amp; Specification</th>
        <th style="width: 8%; text-align: right;">Qty</th>
        <th style="width: 7%; text-align: center;">Unit</th>
        <th style="width: 12%; text-align: right;">Rate (${escapeHtml(po.currency)})</th>
        <th style="width: 8%; text-align: right;">GST</th>
        <th style="width: 13%; text-align: right;">Amount (${escapeHtml(po.currency)})</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>

  <div class="totals-wrap">
    <div class="totals-card">
      <table class="totals-table">
        <tr>
          <td style="color: #475569;">Subtotal</td>
          <td class="text-right font-mono tabular-nums">${escapeHtml(po.currency)} ${formatInr(po.subtotal)}</td>
        </tr>
        <tr>
          <td style="color: #475569;">Taxes (GST)</td>
          <td class="text-right font-mono tabular-nums">${escapeHtml(po.currency)} ${formatInr(po.taxAmount)}</td>
        </tr>
        <tr style="font-weight: 800; font-size: 10pt; background: #f8fafc;">
          <td style="border-bottom: none;">Grand Total</td>
          <td class="text-right font-mono tabular-nums" style="color: #7f1d1d; border-bottom: none;">${escapeHtml(po.currency)} ${formatInr(po.grandTotal)}</td>
        </tr>
      </table>
      <div class="words-bar">
        <strong>Amount in Words:</strong> ${escapeHtml(grandTotalWords)}
      </div>
    </div>
  </div>

  <div class="terms-box">
    <div class="terms-title">Commercial Terms &amp; Conditions</div>
    ${clauseItems
      .map(
        (c, idx) =>
          `<div style="margin-bottom: 3px;"><strong>${idx + 1}. ${escapeHtml(c.label)}:</strong> ${escapeHtml(c.text)}</div>`,
      )
      .join('')}
  </div>

  <div class="signatures">
    <div class="sig-col">
      <div class="sig-space"></div>
      <div class="sig-rule">
        <div style="font-weight:700;color:#0f172a;">Vendor Acceptance &amp; Stamp</div>
        <div style="font-size:7.5pt;color:#64748b;margin-top:2px;">Authorized Signatory with Date</div>
      </div>
    </div>
    <div class="sig-col authorized-signatory-block">
      <div class="sig-space">
        ${stampImg ? `<img src="${stampImg}" alt="Company Stamp" style="max-height:44px;max-width:68px;object-fit:contain;" />` : ''}
        ${sigImg ? `<img src="${sigImg}" alt="Authorized Signature" style="max-height:40px;max-width:120px;object-fit:contain;" />` : ''}
      </div>
      <div class="sig-rule">
        <div style="font-weight:700;color:#0f172a;">For ${escapeHtml(legalSignatoryName)}</div>
        <div style="font-size:7.5pt;color:#64748b;margin-top:2px;">Authorized Signatory</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}
