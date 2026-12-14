import type { CompanyProfile, WeekdayCode } from './profile.schema.js';

export const sharedWorkWeekDays: WeekdayCode[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export const sharedEnabledModules: CompanyProfile['enabledModules'] = {
  crm: true,
  masters: true,
  engineering: true,
  projects: true,
  procurement: true,
  inventory: true,
  execution: true,
  quality: true,
  finance: true,
  amc: true,
  hr: true,
};

export const sharedTemplateSelection: CompanyProfile['templates'] = {
  boqPdf: 'boq-reference-v6-customer',
  quotationPdf: 'boq-reference-v6-customer',
  purchaseOrderPdf: 'po-commercial-v1',
  deliveryChallanPdf: 'dc-dispatch-v1',
  invoicePdf: 'finance-invoice-v2',
  creditNotePdf: 'finance-invoice-v2',
  amcReportPdf: 'amc-service-report-v2',
  supplierReturnPdf: 'rtv-challan-v1',
  payslipPdf: 'hr-payslip-v1',
};
