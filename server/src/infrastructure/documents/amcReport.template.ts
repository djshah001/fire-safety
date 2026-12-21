import type { PdfHeaderMode } from '@fire-safety/shared/pdf-templates';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import {
  buildAuthorizedSignatoryBlock,
  buildPdfDocumentFooterHtml,
  buildPdfDocumentHeaderHtml,
  hasActiveFooterBanner,
} from './commercialBranding.js';
import { escapeHtml } from './purchaseOrder.template.js';

export type PdfAmcVisitReport = {
  visitNumber: string;
  amcNumber: string;
  contractType: 'comprehensive' | 'non_comprehensive';
  status: string;
  scheduledDate: string;
  actualVisitDate: string;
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
  customer: {
    displayName: string;
    legalName?: string | null;
    gstin?: string | null;
  };
  site: {
    name: string;
    address: string;
  };
  technicianName: string;
  verifiedByName?: string | null;
  clientSignatoryName?: string | null;
  clientSignatureDataUrl?: string | null;
  clientRemarks?: string | null;
  findingsSummary?: string | null;
  healthScorePct?: string | null;
  checklistResults: Array<{
    itemKey: string;
    sectionKey?: string | null;
    sectionTitle?: string | null;
    itemType?: string;
    title: string;
    status: string;
    numericValue?: number | null;
    unit?: string | null;
    minValue?: number | null;
    maxValue?: number | null;
    selectedOption?: string | null;
    outOfRange?: boolean;
    remarks?: string | null;
  }>;
  sparesConsumed: Array<{
    itemCode: string;
    itemName: string;
    brandName?: string | null;
    quantity: string;
    unitSymbol: string;
    unitRate: string;
    isBillable: boolean;
  }>;
};

export function amcReportFooter(report: PdfAmcVisitReport) {
  const rightTag = report.isProductionCommercialEnabled
    ? report.companyName
    : 'PROVISIONAL DEMO SERVICE REPORT';
  return buildPdfDocumentFooterHtml({
    leftText: `${report.visitNumber} (${report.amcNumber}) · ${rightTag}`,
    fullFooterDataUrl: report.fullFooterDataUrl,
    showFooterBanner: report.showFooterBanner,
  });
}

function statusBadgeHtml(status: string): string {
  const norm = status.toLowerCase();
  if (norm === 'pass') {
    return `<span class="badge badge-pass">OK</span>`;
  }
  if (norm === 'fail') {
    return `<span class="badge badge-fail">Not OK</span>`;
  }
  return `<span class="badge badge-na">N/A</span>`;
}

function formatReadingHtml(item: PdfAmcVisitReport['checklistResults'][number]): string {
  const parts: string[] = [];
  if (item.numericValue !== undefined && item.numericValue !== null) {
    const valText = `${item.numericValue}${item.unit ? ` ${item.unit}` : ''}`;
    if (item.outOfRange) {
      parts.push(
        `<span class="oor">${escapeHtml(valText)} (Out of range)</span>`,
      );
    } else {
      parts.push(`<span class="mono">${escapeHtml(valText)}</span>`);
    }
    if (
      (item.minValue !== undefined && item.minValue !== null) ||
      (item.maxValue !== undefined && item.maxValue !== null)
    ) {
      parts.push(
        `<div class="sub">Limit: ${item.minValue ?? '—'} to ${item.maxValue ?? '—'}${item.unit ? ` ${escapeHtml(item.unit)}` : ''}</div>`,
      );
    }
  } else if (item.selectedOption) {
    parts.push(`<span>${escapeHtml(item.selectedOption)}</span>`);
  } else {
    parts.push(`<span class="sub">—</span>`);
  }
  return parts.join('');
}

export function buildAmcReportHtml(report: PdfAmcVisitReport) {
  const footerActive = hasActiveFooterBanner(
    report.fullFooterDataUrl,
    report.showFooterBanner,
  );
  const accent = report.sectionBandColor || '#0f172a';

  const passCount = report.checklistResults.filter((r) => r.status === 'pass').length;
  const failCount = report.checklistResults.filter((r) => r.status === 'fail').length;
  const scoredTotal = passCount + failCount;
  const healthScoreNum = report.healthScorePct
    ? Number(report.healthScorePct)
    : scoredTotal > 0
      ? Math.round((passCount / scoredTotal) * 10000) / 100
      : 100;
  const healthScoreDisplay = healthScoreNum.toFixed(1);
  const healthColor =
    healthScoreNum >= 90
      ? '#047857'
      : healthScoreNum >= 70
        ? '#b45309'
        : '#dc2626';

  // Group checklist items by sectionTitle while preserving order
  const sections: Array<{
    title: string;
    items: PdfAmcVisitReport['checklistResults'];
  }> = [];
  const sectionMap = new Map<string, PdfAmcVisitReport['checklistResults']>();
  for (const item of report.checklistResults) {
    const title = (item.sectionTitle || 'General Inspection Checks').trim();
    let bucket = sectionMap.get(title);
    if (!bucket) {
      bucket = [];
      sectionMap.set(title, bucket);
      sections.push({ title, items: bucket });
    }
    bucket.push(item);
  }

  let runningIndex = 0;
  const checklistSectionsHtml =
    sections.length > 0
      ? sections
          .map((section) => {
            const rows = section.items
              .map((item) => {
                runningIndex++;
                return `
        <tr${item.status === 'fail' ? ' class="row-fail"' : ''}>
          <td style="text-align:center;">${runningIndex}</td>
          <td>${escapeHtml(item.title)}</td>
          <td style="text-align:center;">${formatReadingHtml(item)}</td>
          <td style="text-align:center;">${statusBadgeHtml(item.status)}</td>
          <td>${item.remarks ? escapeHtml(item.remarks) : '—'}</td>
        </tr>`;
              })
              .join('');
            return `
        <tr class="section-row">
          <td colspan="5">${escapeHtml(section.title)}</td>
        </tr>
        ${rows}`;
          })
          .join('')
      : `<tr><td colspan="5" style="text-align:center;color:#64748b;">No itemized checklist points recorded.</td></tr>`;

  const spareRows =
    report.sparesConsumed.length > 0
      ? report.sparesConsumed
          .map(
            (s, idx) => `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td style="font-family:monospace;">${escapeHtml(s.itemCode)}</td>
          <td>${escapeHtml(s.itemName)}${s.brandName ? `<div class="sub">Make: ${escapeHtml(s.brandName)}</div>` : ''}</td>
          <td style="text-align:right;font-family:monospace;">${escapeHtml(s.quantity)} ${escapeHtml(s.unitSymbol)}</td>
          <td style="text-align:center;">${s.isBillable ? 'Billable Extra' : 'Covered (AMC)'}</td>
        </tr>`,
          )
          .join('')
      : `<tr><td colspan="5" style="text-align:center;color:#64748b;">No spare parts consumed during this PM visit.</td></tr>`;

  const clientSigImageHtml =
    report.clientSignatureDataUrl &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(
      report.clientSignatureDataUrl,
    )
      ? `<div style="margin:6px 0;"><img src="${report.clientSignatureDataUrl}" alt="Client Signature" style="max-height:48px;max-width:180px;object-fit:contain;" /></div>`
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(report.visitNumber)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm 14mm ${footerActive ? '28mm' : '16mm'} 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; font-size: 11px; line-height: 1.45; }
  .banner { background: #fff7ed; border: 1px solid #fdba74; color: #9a3412; padding: 6px 10px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 12px; border-radius: 4px; }
  .sub { color: #475569; font-size: 9.5px; }
  .doc-title { font-size: 15px; font-weight: 800; text-transform: uppercase; }
  .mono { font-family: monospace; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px; }
  .box { border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px 10px; }
  .box-label { font-size: 9px; text-transform: uppercase; color: #64748b; font-weight: 700; margin-bottom: 4px; }
  .health-strip { display: flex; align-items: center; justify-content: space-between; border: 1px solid #cbd5e1; border-left: 4px solid ${healthColor}; background: #f8fafc; border-radius: 4px; padding: 8px 12px; margin-bottom: 12px; }
  .health-score { font-size: 18px; font-weight: 800; color: ${healthColor}; font-family: monospace; }
  h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #334155; margin: 14px 0 6px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  th, td { border: 1px solid #cbd5e1; padding: 5px 7px; vertical-align: top; }
  th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #334155; text-align: left; }
  .section-row td { background: ${accent}; color: #ffffff; font-weight: 700; font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; }
  .row-fail td { background: #fef2f2; }
  .badge { display: inline-block; padding: 2px 6px; border-radius: 3px; font-size: 9px; font-weight: 700; text-transform: uppercase; }
  .badge-pass { background: #d1fae5; color: #047857; border: 1px solid #6ee7b7; }
  .badge-fail { background: #fee2e2; color: #b91c1c; border: 1px solid #fca5a5; }
  .badge-na { background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }
  .oor { color: #b91c1c; font-weight: 700; font-family: monospace; }
  .sig-row { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 22px; }
  .sig-box { border-top: 1px solid #94a3b8; padding-top: 6px; font-size: 10px; color: #475569; }
</style>
</head>
<body>
  ${report.isProductionCommercialEnabled ? '' : '<div class="banner">Demonstration / Local Development Output — AMC Service Report</div>'}
  ${buildPdfDocumentHeaderHtml({
    companyName: report.companyName,
    subtitle: activeCompanyProfile.defaults.defaultReportSubtitle,
    addressLine: report.companyAddress,
    gstin: report.companyGstin,
    contact: report.companyContact,
    accentColor: accent,
    headerMode: report.headerMode,
    fullLetterheadDataUrl: report.fullLetterheadDataUrl,
    logoDataUrl: report.logoDataUrl,
    rightMetaHtml: `
      <div class="doc-title">PM Service Report</div>
      <div class="mono" style="font-weight:700;">${escapeHtml(report.visitNumber)}</div>
      <div class="sub">Contract: <span class="mono">${escapeHtml(report.amcNumber)}</span> (${report.contractType === 'comprehensive' ? 'Comprehensive' : 'Non-Comprehensive'})</div>
    `,
  })}

  <div class="grid">
    <div class="box">
      <div class="box-label">Customer & Site</div>
      <div style="font-weight:700;">${escapeHtml(report.customer.legalName || report.customer.displayName)}</div>
      <div>${escapeHtml(report.site.name)}</div>
      <div class="sub">${escapeHtml(report.site.address)}</div>
      ${report.customer.gstin ? `<div class="sub mono">GSTIN: ${escapeHtml(report.customer.gstin)}</div>` : ''}
    </div>
    <div class="box">
      <div class="box-label">Visit Details</div>
      <div><strong>Scheduled:</strong> <span class="mono">${escapeHtml(report.scheduledDate)}</span></div>
      <div><strong>Executed:</strong> <span class="mono">${escapeHtml(report.actualVisitDate)}</span></div>
      <div><strong>Technician:</strong> ${escapeHtml(report.technicianName)}</div>
      <div><strong>Verified By:</strong> ${report.verifiedByName ? escapeHtml(report.verifiedByName) : 'Pending'}</div>
    </div>
  </div>

  ${
    report.checklistResults.length > 0
      ? `<div class="health-strip">
          <div>
            <div class="box-label" style="margin-bottom:2px;">Overall System Health Score</div>
            <div class="sub">${passCount} OK · ${failCount} Not OK · ${report.checklistResults.length - scoredTotal} N/A</div>
          </div>
          <div class="health-score">${healthScoreDisplay}%</div>
        </div>`
      : ''
  }

  <h3>Inspection & Maintenance Checklist</h3>
  <table>
    <thead>
      <tr>
        <th style="width:32px;text-align:center;">#</th>
        <th>Inspection Point</th>
        <th style="width:120px;text-align:center;">Reading / Value</th>
        <th style="width:68px;text-align:center;">Result</th>
        <th style="width:155px;">Technician Remarks</th>
      </tr>
    </thead>
    <tbody>${checklistSectionsHtml}</tbody>
  </table>

  <div class="box" style="margin-bottom:10px;">
    <div class="box-label">Findings & Work Summary</div>
    <div>${report.findingsSummary ? escapeHtml(report.findingsSummary) : 'All covered fire protection systems inspected cleanly.'}</div>
  </div>

  <h3>Spare Parts Consumed</h3>
  <table>
    <thead>
      <tr>
        <th style="width:32px;text-align:center;">#</th>
        <th style="width:105px;">Item Code</th>
        <th>Description & Make</th>
        <th style="width:95px;text-align:right;">Qty</th>
        <th style="width:105px;text-align:center;">Coverage</th>
      </tr>
    </thead>
    <tbody>${spareRows}</tbody>
  </table>

  ${
    report.clientRemarks
      ? `<div class="box"><div class="box-label">Client Remarks</div><div>${escapeHtml(report.clientRemarks)}</div></div>`
      : ''
  }

  <div class="sig-row">
    <div class="sig-box">
      ${clientSigImageHtml}
      <strong>Customer Signatory:</strong> ${report.clientSignatoryName ? escapeHtml(report.clientSignatoryName) : '—'}<br/>
      Signed off at site
    </div>
    <div class="sig-box">
      ${buildAuthorizedSignatoryBlock({
        companyName: report.companyName,
        signatoryName: report.verifiedByName,
        roleLabel: `Service Manager Verification (${report.status})`,
        signatureDataUrl: report.signatureDataUrl,
        stampDataUrl: report.stampDataUrl,
        showSignatureAndStamp: report.showSignatureAndStamp,
        align: 'right',
        compact: true,
      })}
    </div>
  </div>
</body>
</html>`;
}
