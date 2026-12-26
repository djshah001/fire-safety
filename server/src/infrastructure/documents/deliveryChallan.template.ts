import type { PdfHeaderMode } from '@fire-safety/shared/pdf-templates';
import {
  buildPdfDocumentFooterHtml,
  buildPdfDocumentHeaderHtml,
  hasActiveFooterBanner,
  isSafeImageDataUrl,
} from './commercialBranding.js';

export type PdfDeliveryChallan = {
  dcNumber: string;
  sourceType?: 'store_mir' | 'discrepancy_replacement' | 'po_direct';
  mirNumber?: string | null;
  poNumber?: string | null;
  dispatchedAt: string;
  companyName: string;
  companyLegalName?: string | null;
  companyAddress?: string | null;
  companyGstin?: string | null;
  companyContact?: string | null;
  headerMode?: PdfHeaderMode;
  sectionBandColor?: string | null;
  fullLetterheadDataUrl?: string;
  fullFooterDataUrl?: string;
  showFooterBanner?: boolean;
  project: {
    number: string;
    title: string;
    siteName: string;
    siteAddress: string;
  };
  warehouse?: {
    code: string;
    name: string;
    address: string;
  } | null;
  dispatchedByName: string;
  transporterName?: string | null;
  vehicleNumber?: string | null;
  receiverName?: string | null;
  notes?: string | null;
  logoDataUrl?: string;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  showSignatureAndStamp?: boolean;
  lines: Array<{
    lineNumber: number;
    itemCode: string;
    itemName: string;
    brandName?: string | null;
    manufacturerModel?: string | null;
    unitSymbol: string;
    dispatchedQty: string;
  }>;
};

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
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

function formatIstDateTime(raw: string) {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
  return formatted.replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}

function toTitleCaseClean(raw: string) {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b([a-z])/gi, (m) => m.toUpperCase());
}

export function deliveryChallanFooter(dc: PdfDeliveryChallan) {
  const refLabel =
    dc.sourceType === 'po_direct'
      ? `Direct Site${dc.poNumber ? ` · PO: ${dc.poNumber}` : ''}`
      : `MIR: ${dc.mirNumber ?? '—'}`;
  return buildPdfDocumentFooterHtml({
    leftText: `${dc.dcNumber} (${refLabel})`,
    fullFooterDataUrl: dc.fullFooterDataUrl,
    showFooterBanner: dc.showFooterBanner,
  });
}

export function buildDeliveryChallanHtml(dc: PdfDeliveryChallan) {
  const footerActive = hasActiveFooterBanner(dc.fullFooterDataUrl, dc.showFooterBanner);
  const formattedDispatchedAt = formatIstDateTime(dc.dispatchedAt);
  const vehicleNo = dc.vehicleNumber?.trim() ? dc.vehicleNumber.trim().toUpperCase() : '—';
  const transporter = dc.transporterName?.trim()
    ? toTitleCaseClean(dc.transporterName)
    : 'Company / Direct';
  const receiver = dc.receiverName?.trim()
    ? toTitleCaseClean(dc.receiverName)
    : 'Assigned Site Engineer';

  const legalSignatoryName = dc.companyLegalName?.trim() || dc.companyName;
  const isDirectToSite = dc.sourceType === 'po_direct' || !dc.warehouse;
  const dispatchBadgeLabel = isDirectToSite
    ? 'Direct-to-Site Delivery'
    : 'Warehouse Dispatch';
  const refLine =
    dc.sourceType === 'po_direct'
      ? `Ref: <strong>${escapeHtml(dc.poNumber ?? 'Authorized PO')}</strong>`
      : `Ref: <strong>${escapeHtml(dc.mirNumber ?? '—')}</strong>`;

  const showSignatoryVisuals = dc.showSignatureAndStamp !== false;
  const sigImg = showSignatoryVisuals && isSafeImageDataUrl(dc.signatureDataUrl) ? dc.signatureDataUrl : null;
  const stampImg = showSignatoryVisuals && isSafeImageDataUrl(dc.stampDataUrl) ? dc.stampDataUrl : null;

  const titleMetaStripHtml = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
      <div style="flex:1;min-width:0;">
        <div style="font-size:15px;font-weight:800;letter-spacing:0.03em;text-transform:uppercase;color:#7f1d1d;line-height:1.2;">DELIVERY CHALLAN</div>
        <div style="margin-top:4px;">
          <span style="display:inline-block;padding:2px 7px;border-radius:4px;font-size:8.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;${
            isDirectToSite
              ? 'background:#fef3c7;color:#92400e;border:1px solid #fcd34d;'
              : 'background:#e0f2fe;color:#075985;border:1px solid #bae6fd;'
          }">${dispatchBadgeLabel}</span>
        </div>
      </div>
      <div style="text-align:right;white-space:nowrap;line-height:1.45;font-size:9.5px;color:#334155;">
        <div>DC No: <strong style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#0f172a;font-size:10.5px;">${escapeHtml(dc.dcNumber)}</strong></div>
        <div>${refLine}</div>
        <div>Dispatched: ${escapeHtml(formattedDispatchedAt)}</div>
      </div>
    </div>
  `;

  const stackedRightMetaHtml = `
    <div style="text-align:right;white-space:nowrap;line-height:1.45;font-size:9.5px;color:#334155;">
      <div style="font-size:14px;font-weight:800;letter-spacing:0.02em;color:#7f1d1d;">DELIVERY CHALLAN</div>
      <div style="margin-top:2px;">
        <span style="display:inline-block;padding:1.5px 6px;border-radius:4px;font-size:8px;font-weight:700;text-transform:uppercase;${
          isDirectToSite ? 'background:#fef3c7;color:#92400e;' : 'background:#e0f2fe;color:#075985;'
        }">${dispatchBadgeLabel}</span>
      </div>
      <div style="margin-top:3px;">DC No: <strong style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#0f172a;">${escapeHtml(dc.dcNumber)}</strong></div>
      <div>${refLine}</div>
      <div>Dispatched: ${escapeHtml(formattedDispatchedAt)}</div>
    </div>
  `;

  const rows = dc.lines
    .map(
      (line) => `
    <tr>
      <td class="text-center">${line.lineNumber}</td>
      <td>
        <div class="item-name">${escapeHtml(line.itemName)}</div>
        <div class="item-meta">
          ${
            line.brandName
              ? `Make: ${escapeHtml(line.brandName)}${
                  line.manufacturerModel ? ` (${escapeHtml(line.manufacturerModel)})` : ''
                } · `
              : ''
          }<span class="font-mono">Code: ${escapeHtml(line.itemCode)}</span>
        </div>
      </td>
      <td class="text-center uppercase">${escapeHtml(line.unitSymbol)}</td>
      <td class="text-right font-mono font-semibold tabular-nums">${formatQty(line.dispatchedQty)}</td>
      <td class="text-right"><span class="verify-box"></span></td>
    </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(dc.dcNumber)} - Delivery Challan</title>
  <style>
    @page {
      size: A5 portrait;
      margin: 7mm 7mm ${footerActive ? '22mm' : '12mm'} 7mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 10px;
      line-height: 1.35;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 0;
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 10px;
    }
    .panel {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 10px;
      background: #f8fafc;
      display: flex;
      flex-direction: column;
    }
    .panel h3 {
      margin: 0 0 4px 0;
      font-size: 8.5px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #64748b;
    }
    .panel-title {
      font-size: 11px;
      font-weight: 700;
      color: #0f172a;
      margin-bottom: 2px;
    }
    .panel-sub {
      font-size: 9.5px;
      color: #475569;
      margin-top: 2px;
    }
    .logistics {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 10px;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 7px 10px;
    }
    .logistics .label {
      font-size: 8.5px;
      text-transform: uppercase;
      color: #64748b;
      margin-bottom: 2px;
    }
    .logistics .value {
      font-size: 10px;
      font-weight: 700;
      color: #0f172a;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 10px;
      table-layout: fixed;
    }
    thead {
      display: table-header-group;
    }
    tr {
      page-break-inside: avoid;
    }
    th {
      background: #0f172a;
      color: #ffffff;
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 6px 6px;
      text-align: left;
    }
    td {
      padding: 6px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
      font-size: 10px;
      word-wrap: break-word;
    }
    .item-name {
      font-size: 11px;
      font-weight: 700;
      color: #0f172a;
    }
    .item-meta {
      font-size: 9px;
      color: #64748b;
      margin-top: 2px;
    }
    .verify-box {
      display: inline-block;
      width: 48px;
      height: 14px;
      border-bottom: 1px solid #94a3b8;
    }
    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .uppercase { text-transform: uppercase; }
    .font-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .font-semibold { font-weight: 600; }
    .tabular-nums { font-variant-numeric: tabular-nums; }
    .signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin-top: 24px;
      page-break-inside: avoid;
      break-inside: avoid;
      align-items: end;
    }
    .sig-col {
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
    }
    .sig-top {
      font-size: 9.5px;
      font-weight: 700;
      color: #0f172a;
    }
    .sig-name-line {
      font-size: 9px;
      color: #475569;
      margin-top: 2px;
    }
    .sig-space {
      height: 28px;
      display: flex;
      align-items: flex-end;
      gap: 8px;
      margin: 4px 0;
    }
    .sig-rule {
      border-top: 1px solid #94a3b8;
      padding-top: 4px;
      font-size: 9px;
      color: #334155;
    }
  </style>
</head>
<body>
  ${buildPdfDocumentHeaderHtml({
    companyName: dc.companyName,
    subtitle: 'DELIVERY CHALLAN · Material Dispatch & Site Transfer',
    addressLine: dc.companyAddress,
    gstin: dc.companyGstin,
    contact: dc.companyContact,
    accentColor: dc.sectionBandColor || '#0f172a',
    headerMode: dc.headerMode,
    fullLetterheadDataUrl: dc.fullLetterheadDataUrl,
    logoDataUrl: dc.logoDataUrl,
    fullBannerStripHtml: titleMetaStripHtml,
    rightMetaHtml: stackedRightMetaHtml,
  })}

  <div class="grid">
    <div class="panel">
      ${
        isDirectToSite
          ? `<h3>Dispatch Origin</h3>
             <div class="panel-title">Direct-to-Site Delivery</div>
             <div class="panel-sub">Authorized direct vendor shipment${
               dc.poNumber ? ` · PO Ref: <span class="font-mono">${escapeHtml(dc.poNumber)}</span>` : ''
             }</div>`
          : `<h3>Dispatching Warehouse</h3>
             <div class="panel-title">${escapeHtml(dc.warehouse!.name)}</div>
             <div class="panel-sub font-mono">${escapeHtml(dc.warehouse!.code)}</div>
             <div class="panel-sub">${escapeHtml(dc.warehouse!.address)}</div>`
      }
    </div>
    <div class="panel">
      <h3>Project &amp; Destination Site</h3>
      <div class="panel-title">${escapeHtml(dc.project.title || dc.project.siteName)}</div>
      <div class="panel-sub font-mono">Project Ref: ${escapeHtml(dc.project.number)}</div>
      <div class="panel-sub">${escapeHtml(dc.project.siteName)} — ${escapeHtml(dc.project.siteAddress)}</div>
    </div>
  </div>

  <div class="logistics">
    <div>
      <div class="label">Dispatched By</div>
      <div class="value">${escapeHtml(dc.dispatchedByName)}</div>
    </div>
    <div>
      <div class="label">Transporter</div>
      <div class="value">${escapeHtml(transporter)}</div>
    </div>
    <div>
      <div class="label">Vehicle No.</div>
      <div class="value font-mono">${escapeHtml(vehicleNo)}</div>
    </div>
    <div>
      <div class="label">Site Receiver</div>
      <div class="value">${escapeHtml(receiver)}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th class="text-center" style="width: 6%;">#</th>
        <th style="width: 56%;">Item &amp; Approved Make</th>
        <th class="text-center" style="width: 10%;">Unit</th>
        <th class="text-right" style="width: 14%;">Dispatched</th>
        <th class="text-right" style="width: 14%;">Verified Qty</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>

  ${
    dc.notes
      ? `<div class="panel" style="margin-bottom: 10px;">
          <h3>Dispatch Remarks</h3>
          <div class="panel-sub">${escapeHtml(dc.notes)}</div>
        </div>`
      : ''
  }

  <div class="signatures">
    <div class="sig-col authorized-signatory-block">
      <div class="sig-top">${
        isDirectToSite ? 'Authorized Dispatch By' : 'Issued By (Storekeeper)'
      }</div>
      <div class="sig-name-line">Name: ${escapeHtml(dc.dispatchedByName)}</div>
      <div class="sig-space">
        ${stampImg ? `<img src="${stampImg}" alt="Company Stamp" style="max-height:28px;max-width:48px;object-fit:contain;" />` : ''}
        ${sigImg ? `<img src="${sigImg}" alt="Authorized Signature" style="max-height:26px;max-width:90px;object-fit:contain;" />` : ''}
      </div>
      <div class="sig-rule">
        <strong>For ${escapeHtml(legalSignatoryName)}</strong> · Authorized Signatory
      </div>
    </div>
    <div class="sig-col">
      <div class="sig-top">Received &amp; Verified At Site (POD)</div>
      <div class="sig-name-line">Site Engineer / PM Name: ___________________</div>
      <div class="sig-space"></div>
      <div class="sig-rule">
        Signature, Stamp &amp; Date
      </div>
    </div>
  </div>
</body>
</html>`;
}
