import {
  activeCompanyProfile,
  type CompanyProfile,
  type TemplateMap,
} from '../../../config/profiles/index.js';
import {
  renderDemoQuotationPdf,
  renderLocalQuotationPdf,
  renderProfessionalQuotationPdf,
} from '../../../modules/engineering/quotation.pdf.js';
import { renderAmcServiceReportPdf } from '../amcReport.pdf.js';
import { renderDeliveryChallanPdf } from '../deliveryChallan.pdf.js';
import { renderCreditNotePdf, renderInvoicePdf } from '../invoice.pdf.js';
import { renderPayslipPdf } from '../payslip.pdf.js';
import { renderPurchaseOrderPdf } from '../purchaseOrder.pdf.js';
import { renderSupplierReturnPdf } from '../supplierReturn.pdf.js';

const boqPdfRenderers: Record<TemplateMap['boqPdf'], typeof renderDemoQuotationPdf> = {
  'boq-reference-v6-customer': renderDemoQuotationPdf,
  local: renderLocalQuotationPdf,
  professional: renderProfessionalQuotationPdf,
};

const quotationPdfRenderers: Record<TemplateMap['quotationPdf'], typeof renderDemoQuotationPdf> = {
  'boq-reference-v6-customer': renderDemoQuotationPdf,
  local: renderLocalQuotationPdf,
  professional: renderProfessionalQuotationPdf,
};

const purchaseOrderPdfRenderers: Record<TemplateMap['purchaseOrderPdf'], typeof renderPurchaseOrderPdf> = {
  'po-commercial-v1': renderPurchaseOrderPdf,
};

const deliveryChallanPdfRenderers: Record<TemplateMap['deliveryChallanPdf'], typeof renderDeliveryChallanPdf> = {
  'dc-dispatch-v1': renderDeliveryChallanPdf,
};

const invoicePdfRenderers: Record<TemplateMap['invoicePdf'], typeof renderInvoicePdf> = {
  'finance-invoice-v2': renderInvoicePdf,
};

const creditNotePdfRenderers: Record<TemplateMap['creditNotePdf'], typeof renderCreditNotePdf> = {
  'finance-invoice-v2': renderCreditNotePdf,
};

const amcReportPdfRenderers: Record<TemplateMap['amcReportPdf'], typeof renderAmcServiceReportPdf> = {
  'amc-service-report-v2': renderAmcServiceReportPdf,
};

const supplierReturnPdfRenderers: Record<TemplateMap['supplierReturnPdf'], typeof renderSupplierReturnPdf> = {
  'rtv-challan-v1': renderSupplierReturnPdf,
};

const payslipPdfRenderers: Record<TemplateMap['payslipPdf'], typeof renderPayslipPdf> = {
  'hr-payslip-v1': renderPayslipPdf,
};

function resolveTemplate<TKey extends string, TRenderer>(
  table: Record<TKey, TRenderer>,
  key: TKey,
  slot: string,
): TRenderer {
  const renderer = table[key];
  if (!renderer) {
    throw new Error(`No PDF template renderer registered for ${slot} (${key}).`);
  }
  return renderer;
}

export function getPdfTemplates(
  profile: CompanyProfile = activeCompanyProfile,
  overrides?: {
    boqPdf?: TemplateMap['boqPdf'];
    quotationPdf?: TemplateMap['quotationPdf'];
  },
) {
  return {
    boqPdf: resolveTemplate(
      boqPdfRenderers,
      overrides?.boqPdf ?? profile.templates.boqPdf,
      'boqPdf',
    ),
    quotationPdf: resolveTemplate(
      quotationPdfRenderers,
      overrides?.quotationPdf ?? profile.templates.quotationPdf,
      'quotationPdf',
    ),
    purchaseOrderPdf: resolveTemplate(purchaseOrderPdfRenderers, profile.templates.purchaseOrderPdf, 'purchaseOrderPdf'),
    deliveryChallanPdf: resolveTemplate(deliveryChallanPdfRenderers, profile.templates.deliveryChallanPdf, 'deliveryChallanPdf'),
    invoicePdf: resolveTemplate(invoicePdfRenderers, profile.templates.invoicePdf, 'invoicePdf'),
    creditNotePdf: resolveTemplate(creditNotePdfRenderers, profile.templates.creditNotePdf, 'creditNotePdf'),
    amcReportPdf: resolveTemplate(amcReportPdfRenderers, profile.templates.amcReportPdf, 'amcReportPdf'),
    supplierReturnPdf: resolveTemplate(supplierReturnPdfRenderers, profile.templates.supplierReturnPdf, 'supplierReturnPdf'),
    payslipPdf: resolveTemplate(payslipPdfRenderers, profile.templates.payslipPdf, 'payslipPdf'),
  };
}
