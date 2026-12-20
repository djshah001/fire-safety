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
  clientRemarks?: string | null;
  findingsSummary?: string | null;
  checklistResults: Array<{
    itemKey: string;
    title: string;
    status: string;
    remarks?: string | null;
  }>;
  sparesConsumed: Array<{
    itemCode: string;
    itemName: string;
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

export function buildAmcReportHtml(report: PdfAmcVisitReport) {
  const footerActive = hasActiveFooterBanner(report.fullFooterDataUrl, report.showFooterBanner);
  const checklistRows =
    report.checklistResults.length > 0
      ? report.checklistResults
          .map(
            (item, idx) => `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td>${escapeHtml(item.title)}</td>
          <td style="text-align:center;font-weight:700;text-transform:uppercase;color:${
            item.status === 'pass'
              ? '#047857'
              : item.status === 'fail'
                ? '#dc2626'
                : '#475569'
          };">${escapeHtml(item.status)}</td>
          <td>${item.remarks ? escapeHtml(item.remarks) : '—'}</td>
        </tr>`,
          )
          .join('')
      : `<tr><td colspan="4" style="text-align:center;color:#64748b;">No itemized checklist points recorded.</td></tr>`;

  const spareRows =
    report.sparesConsumed.length > 0
      ? report.sparesConsumed
          .map(
            (s, idx) => `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td style="font-family:monospace;">${escapeHtml(s.itemCode)}</td>
          <td>${escapeHtml(s.itemName)}</td>
          <td style="text-align:right;font-family:monospace;">${escapeHtml(s.quantity)} ${escapeHtml(s.unitSymbol)}</td>
          <td style="text-align:center;">${s.isBillable ? 'Billable Extra' : 'Covered (AMC)'}</td>
        </tr>`,
          )
          .join('')
      : `<tr><td colspan="5" style="text-align:center;color:#64748b;">No spare parts consumed during this PM visit.</td></tr>`;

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
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
  .brand { font-size: 18px; font-weight: 800; letter-spacing: -0.02em; }
  .sub { color: #475569; font-size: 10px; }
  .doc-meta { text-align: right; }
  .doc-title { font-size: 15px; font-weight: 800; text-transform: uppercase; }
  .mono { font-family: monospace; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
  .box { border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px 10px; }
  .box-label { font-size: 9px; text-transform: uppercase; color: #64748b; font-weight: 700; margin-bottom: 4px; }
  h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #334155; margin: 14px 0 6px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  th, td { border: 1px solid #cbd5e1; padding: 5px 7px; vertical-align: top; }
  th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #334155; text-align: left; }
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
    accentColor: report.sectionBandColor || '#0f172a',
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

  <h3>Inspection & Maintenance Checklist</h3>
  <table>
    <thead>
      <tr>
        <th style="width:36px;text-align:center;">#</th>
        <th>Inspection Point</th>
        <th style="width:72px;text-align:center;">Result</th>
        <th>Technician Remarks</th>
      </tr>
    </thead>
    <tbody>${checklistRows}</tbody>
  </table>

  <div class="box" style="margin-bottom:10px;">
    <div class="box-label">Findings & Work Summary</div>
    <div>${report.findingsSummary ? escapeHtml(report.findingsSummary) : 'All covered fire protection systems inspected cleanly.'}</div>
  </div>

  <h3>Spare Parts Consumed</h3>
  <table>
    <thead>
      <tr>
        <th style="width:36px;text-align:center;">#</th>
        <th style="width:110px;">Item Code</th>
        <th>Description</th>
        <th style="width:100px;text-align:right;">Qty</th>
        <th style="width:110px;text-align:center;">Contract Coverage</th>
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
