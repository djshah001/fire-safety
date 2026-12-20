import type { PdfHeaderMode } from '@fire-safety/shared/pdf-templates';
import {
  buildAuthorizedSignatoryBlock,
  buildPdfDocumentFooterHtml,
  buildPdfDocumentHeaderHtml,
  hasActiveFooterBanner,
} from './commercialBranding.js';
import { escapeHtml } from './purchaseOrder.template.js';

export type PdfPayslipAdjustment = {
  adjustmentType: string;
  direction: 'earning' | 'deduction';
  amount: string;
  description: string;
};

export type PdfPayslip = {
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
  logoDataUrl?: string;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  showSignatureAndStamp?: boolean;
  isProductionCommercialEnabled?: boolean;
  runNumber: string;
  year: number;
  month: number;
  paymentDate: string | null;
  paymentReference: string | null;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  designationName: string | null;
  panMaskedOrStat: string | null;
  pfUan: string | null;
  esicNumber: string | null;
  bankAccountMasked: string | null;
  bankIfscCode: string | null;
  bankName: string | null;
  daysInMonth: number;
  employedDays: number;
  payableDays: string;
  lopDays: string;
  paidLeaveDays: string;
  earnedBasic: string;
  earnedDa: string;
  earnedHra: string;
  earnedConveyance: string;
  earnedSpecial: string;
  earnedOtherFixed: string;
  overtimePay: string;
  holidayWorkPay: string;
  weekOffWorkPay: string;
  positiveAdjustmentsTotal: string;
  grossEarnings: string;
  empEpf: string;
  empEsic: string;
  ptAmount: string;
  tdsAmount: string;
  negativeAdjustmentsTotal: string;
  advanceRecoveryAmount: string;
  totalDeductions: string;
  netPay: string;
  emprEpf: string;
  emprEps: string;
  emprEdli: string;
  epfAdminCharges: string;
  emprEsic: string;
  totalEmployerContributions: string;
  adjustments: PdfPayslipAdjustment[];
};

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
] as const;

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seven' + 'ty', 'Eighty', 'Ninety'] as const;

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const ten = Math.floor(n / 10);
  const one = n % 10;
  return `${TENS[ten] ?? ''}${one > 0 ? ` ${ONES[one]}` : ''}`.trim();
}

function integerToIndianWords(num: number): string {
  if (num === 0) return 'Zero';
  const crore = Math.floor(num / 10_000_000);
  const lakh = Math.floor((num % 10_000_000) / 100_000);
  const thousand = Math.floor((num % 100_000) / 1_000);
  const hundred = Math.floor((num % 1_000) / 100);
  const rest = num % 100;

  const parts: string[] = [];
  if (crore > 0) parts.push(`${integerToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsToWords(rest));
  return parts.join(' ').trim();
}

export function formatInrAmountInWords(amountStr: string): string {
  const num = Number(amountStr);
  if (!Number.isFinite(num) || num < 0) return 'INR Zero Only';
  const whole = Math.floor(num + 1e-9);
  const paise = Math.round((num - whole) * 100);
  const wholeWords = integerToIndianWords(whole);
  if (paise > 0) {
    return `INR ${wholeWords} and ${twoDigitsToWords(paise)} Paise Only`;
  }
  return `INR ${wholeWords} Only`;
}

function formatMonthYear(year: number, month: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 15)));
}

function moneyRow(label: string, amount: string): string {
  if (Number(amount) <= 0) return '';
  return `<tr><td>${escapeHtml(label)}</td><td class="num">${escapeHtml(amount)}</td></tr>`;
}

export function payslipFooter(doc: PdfPayslip) {
  const periodLabel = formatMonthYear(doc.year, doc.month);
  const rightTag = doc.isProductionCommercialEnabled
    ? doc.companyName
    : 'PROVISIONAL / DEMO PAYSLIP';
  return buildPdfDocumentFooterHtml({
    leftText: `${doc.runNumber} · ${doc.employeeCode} · ${periodLabel} · ${rightTag}`,
    rightText: 'System-generated payslip',
    fullFooterDataUrl: doc.fullFooterDataUrl,
    showFooterBanner: doc.showFooterBanner,
  });
}

export function buildPayslipHtml(doc: PdfPayslip): string {
  const footerActive = hasActiveFooterBanner(doc.fullFooterDataUrl, doc.showFooterBanner);
  const periodLabel = formatMonthYear(doc.year, doc.month);
  const netWords = formatInrAmountInWords(doc.netPay);
  const earningRows = [
    moneyRow('Basic Salary', doc.earnedBasic),
    moneyRow('Dearness Allowance (DA)', doc.earnedDa),
    moneyRow('House Rent Allowance (HRA)', doc.earnedHra),
    moneyRow('Conveyance Allowance', doc.earnedConveyance),
    moneyRow('Special Allowance', doc.earnedSpecial),
    moneyRow('Other Fixed Allowance', doc.earnedOtherFixed),
    moneyRow('Overtime Pay', doc.overtimePay),
    moneyRow('Holiday Work Pay', doc.holidayWorkPay),
    moneyRow('Week-Off Work Pay', doc.weekOffWorkPay),
    ...doc.adjustments
      .filter((a) => a.direction === 'earning')
      .map((a) =>
        moneyRow(
          `${a.adjustmentType.replace(/_/g, ' ').toUpperCase()}: ${a.description}`,
          a.amount,
        ),
      ),
  ]
    .filter(Boolean)
    .join('');

  const deductionRows = [
    moneyRow('Employee EPF', doc.empEpf),
    moneyRow('Employee ESIC', doc.empEsic),
    moneyRow('Professional Tax (PT)', doc.ptAmount),
    moneyRow('Tax Deducted at Source (TDS)', doc.tdsAmount),
    moneyRow('Salary Advance Recovery', doc.advanceRecoveryAmount),
    ...doc.adjustments
      .filter((a) => a.direction === 'deduction')
      .map((a) =>
        moneyRow(
          `${a.adjustmentType.replace(/_/g, ' ').toUpperCase()}: ${a.description}`,
          a.amount,
        ),
      ),
  ]
    .filter(Boolean)
    .join('');

  const employerRows = [
    moneyRow('Employer EPF', doc.emprEpf),
    moneyRow('Employer EPS', doc.emprEps),
    moneyRow('Employer EDLI', doc.emprEdli),
    moneyRow('EPF Admin Charges', doc.epfAdminCharges),
    moneyRow('Employer ESIC', doc.emprEsic),
  ]
    .filter(Boolean)
    .join('');

  const watermarkBanner = doc.isProductionCommercialEnabled
    ? ''
    : `<div class="banner">PROVISIONAL / DEMO PAYSLIP — Commercial production mode is disabled</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Payslip ${escapeHtml(doc.employeeCode)} ${escapeHtml(periodLabel)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm 14mm ${footerActive ? '28mm' : '16mm'} 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; font-size: 11px; line-height: 1.4; }
  .banner { background: #fff7ed; border: 1px solid #fdba74; color: #9a3412; padding: 6px 10px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 12px; border-radius: 4px; text-align: center; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; }
  .brand-wrap { display: flex; align-items: center; gap: 10px; }
  .logo { max-height: 44px; max-width: 140px; object-fit: contain; }
  .brand { font-size: 17px; font-weight: 800; letter-spacing: -0.02em; }
  .sub { color: #475569; font-size: 10px; }
  .doc-meta { text-align: right; }
  .doc-title { font-size: 15px; font-weight: 800; text-transform: uppercase; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
  .box { border: 1px solid #cbd5e1; border-radius: 4px; padding: 8px 10px; }
  .box-label { font-size: 9px; text-transform: uppercase; color: #64748b; font-weight: 700; margin-bottom: 4px; }
  .kv { display: flex; justify-content: space-between; gap: 8px; padding: 1px 0; }
  .kv span:first-child { color: #475569; }
  .mono { font-family: monospace; }
  .days-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 12px; }
  .day-cell { border: 1px solid #cbd5e1; border-radius: 4px; padding: 6px 8px; text-align: center; }
  .day-cell .lbl { font-size: 9px; text-transform: uppercase; color: #64748b; }
  .day-cell .val { font-size: 13px; font-weight: 700; font-family: monospace; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  th, td { border: 1px solid #cbd5e1; padding: 5px 7px; }
  th { background: #f1f5f9; font-size: 10px; text-transform: uppercase; color: #334155; text-align: left; }
  td.num, th.num { text-align: right; font-family: monospace; }
  tr.total td { background: #f8fafc; font-weight: 700; }
  .net-box { border: 2px solid #0f172a; border-radius: 4px; padding: 10px 12px; background: #f8fafc; margin-top: 8px; display: flex; justify-content: space-between; align-items: center; }
  .net-label { font-size: 11px; text-transform: uppercase; font-weight: 700; color: #334155; }
  .net-words { font-size: 10px; color: #475569; margin-top: 2px; }
  .net-val { font-size: 18px; font-weight: 800; font-family: monospace; }
  .note { margin-top: 10px; font-size: 9px; color: #64748b; }
</style>
</head>
<body>
${watermarkBanner}
${buildPdfDocumentHeaderHtml({
  companyName: doc.companyLegalName || doc.companyName,
  addressLine: doc.companyAddress,
  gstin: doc.companyGstin,
  contact: doc.companyContact,
  accentColor: doc.sectionBandColor || '#0f172a',
  headerMode: doc.headerMode,
  fullLetterheadDataUrl: doc.fullLetterheadDataUrl,
  logoDataUrl: doc.logoDataUrl,
  rightMetaHtml: `
    <div class="doc-title">Salary Payslip</div>
    <div class="sub">${escapeHtml(periodLabel)} · Run <span class="mono">${escapeHtml(doc.runNumber)}</span></div>
    ${doc.paymentDate ? `<div class="sub">Paid on ${escapeHtml(doc.paymentDate)}${doc.paymentReference ? ` (Ref: ${escapeHtml(doc.paymentReference)})` : ''}</div>` : ''}
  `,
})}

<div class="grid">
  <div class="box">
    <div class="box-label">Employee Details</div>
    <div class="kv"><span>Employee Code</span><strong class="mono">${escapeHtml(doc.employeeCode)}</strong></div>
    <div class="kv"><span>Employee Name</span><strong>${escapeHtml(doc.employeeName)}</strong></div>
    <div class="kv"><span>Department</span><span>${escapeHtml(doc.departmentName || '—')}</span></div>
    <div class="kv"><span>Designation</span><span>${escapeHtml(doc.designationName || '—')}</span></div>
  </div>
  <div class="box">
    <div class="box-label">Statutory & Bank Details</div>
    <div class="kv"><span>PAN</span><span class="mono">${escapeHtml(doc.panMaskedOrStat || '—')}</span></div>
    <div class="kv"><span>PF UAN</span><span class="mono">${escapeHtml(doc.pfUan || '—')}</span></div>
    <div class="kv"><span>ESIC No.</span><span class="mono">${escapeHtml(doc.esicNumber || '—')}</span></div>
    <div class="kv"><span>Bank A/c</span><span class="mono">${escapeHtml(doc.bankAccountMasked || '—')}${doc.bankIfscCode ? ` (${escapeHtml(doc.bankIfscCode)})` : ''}</span></div>
  </div>
</div>

<div class="days-strip">
  <div class="day-cell"><div class="lbl">Days in Month</div><div class="val">${doc.daysInMonth}</div></div>
  <div class="day-cell"><div class="lbl">Employed Days</div><div class="val">${doc.employedDays}</div></div>
  <div class="day-cell"><div class="lbl">Payable Days</div><div class="val">${escapeHtml(doc.payableDays)}</div></div>
  <div class="day-cell"><div class="lbl">LOP Days</div><div class="val">${escapeHtml(doc.lopDays)}</div></div>
  <div class="day-cell"><div class="lbl">Paid Leave</div><div class="val">${escapeHtml(doc.paidLeaveDays)}</div></div>
</div>

<div class="grid">
  <table>
    <thead><tr><th>Earnings</th><th class="num">Amount (INR)</th></tr></thead>
    <tbody>
      ${earningRows || '<tr><td colspan="2" style="color:#64748b;">No earnings recorded.</td></tr>'}
      <tr class="total"><td>Gross Earnings</td><td class="num">${escapeHtml(doc.grossEarnings)}</td></tr>
    </tbody>
  </table>
  <table>
    <thead><tr><th>Employee Deductions</th><th class="num">Amount (INR)</th></tr></thead>
    <tbody>
      ${deductionRows || '<tr><td colspan="2" style="color:#64748b;">No deductions.</td></tr>'}
      <tr class="total"><td>Total Deductions</td><td class="num">${escapeHtml(doc.totalDeductions)}</td></tr>
    </tbody>
  </table>
</div>

<div class="net-box">
  <div>
    <div class="net-label">Net Salary Payable</div>
    <div class="net-words">${escapeHtml(netWords)}</div>
  </div>
  <div class="net-val">INR ${escapeHtml(doc.netPay)}</div>
</div>

${employerRows ? `
<table style="margin-top:12px;">
  <thead><tr><th>Employer Statutory Contributions (Not Deducted from Net Pay)</th><th class="num">Amount (INR)</th></tr></thead>
  <tbody>
    ${employerRows}
    <tr class="total"><td>Total Employer Contributions</td><td class="num">${escapeHtml(doc.totalEmployerContributions)}</td></tr>
  </tbody>
</table>` : ''}

${
  doc.showSignatureAndStamp === true
    ? `<div style="margin-top:16px;display:flex;justify-content:flex-end;font-size:10px;">
        ${buildAuthorizedSignatoryBlock({
          companyName: doc.companyName,
          signatureDataUrl: doc.signatureDataUrl,
          stampDataUrl: doc.stampDataUrl,
          showSignatureAndStamp: true,
          align: 'right',
          compact: true,
        })}
      </div>`
    : `<div class="note">This is a computer-generated payslip and does not require a physical signature.</div>`
}
</body>
</html>`;
}
