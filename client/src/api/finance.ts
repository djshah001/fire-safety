import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type InvoiceStatus =
  | 'draft'
  | 'pending_approval'
  | 'issued'
  | 'partially_paid'
  | 'paid'
  | 'cancelled';

export type PaymentMethod = 'cash' | 'bank_transfer' | 'cheque' | 'upi' | 'other';
export type PaymentBucket = 'cash' | 'non_cash';
export type ReceiptStatus = 'recorded' | 'verified' | 'reversed';
export type VendorBillStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'partially_paid'
  | 'paid'
  | 'cancelled';
export type VendorBillMatchStatus = 'matched' | 'variance_flagged';
export type TallyExportFormat = 'xlsx' | 'csv' | 'tally_xml';

export type CustomerInvoiceSummary = {
  id: string;
  invoiceNumber: string;
  projectId: string;
  projectNumber: string;
  projectTitle: string;
  customerId: string;
  customerName: string;
  milestoneId: string | null;
  milestoneName: string | null;
  paymentScheduleRowId?: string | null;
  status: InvoiceStatus;
  invoiceDate: string;
  dueDate: string;
  currency: string;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  retentionAmount: string;
  roundingAdjustment: string;
  grandTotal: string;
  creditNoteTotal: string;
  amountPaid: string;
  balanceDue: string;
  hasPdf: boolean;
  createdByUserId: string;
  approvedByUserId: string | null;
  issuedAt: string | null;
  rowVersion: number;
  createdAt: string;
};

export type InvoiceLine = {
  id: string;
  lineNumber: number;
  description: string;
  hsnSacCode: string | null;
  quantity: string;
  unitSymbol: string;
  unitRate: string;
  taxPercent: string;
  taxAmount: string;
  lineTotal: string;
};

export type CreditNoteItem = {
  id: string;
  creditNoteNumber: string;
  invoiceId: string;
  invoiceNumber?: string;
  status: 'draft' | 'issued';
  creditDate: string;
  reason: string;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  hasPdf: boolean;
  createdByUserId: string;
  approvedByUserId: string | null;
  issuedAt: string | null;
  rowVersion: number;
};

export type CustomerInvoiceDetail = CustomerInvoiceSummary & {
  customerDisplayName: string;
  customerLegalName: string | null;
  customerGstin: string | null;
  createdByName: string;
  milestoneNumber: string | null;
  notes: string | null;
  taxBreakdownJson: Array<{
    label: string;
    ratePercent: string;
    taxableAmount: string;
    taxAmount: string;
  }>;
  lines: InvoiceLine[];
  creditNotes: CreditNoteItem[];
  allocations: Array<{
    id: string;
    receiptId: string;
    receiptNumber: string;
    paymentMethod: PaymentMethod;
    paymentBucket: PaymentBucket;
    receiptDate: string;
    allocatedAmount: string;
    createdAt: string;
  }>;
};

export type CustomerReceipt = {
  id: string;
  receiptNumber: string;
  projectId: string;
  projectNumber: string;
  projectTitle: string;
  customerId: string;
  customerName: string;
  paymentMethod: PaymentMethod;
  paymentBucket: PaymentBucket;
  receiptDate: string;
  amount: string;
  allocatedAmount: string;
  unallocatedAmount: string;
  referenceNumber: string | null;
  hasEvidence: boolean;
  evidenceOriginalName: string | null;
  status: ReceiptStatus;
  recordedByUserId: string;
  verifiedByUserId: string | null;
  verifiedAt: string | null;
  reversalReason?: string | null;
  notes: string | null;
  rowVersion: number;
  createdAt: string;
};

export type VendorBillSummary = {
  id: string;
  billEntryNumber: string;
  projectId: string | null;
  projectNumber: string | null;
  vendorId: string;
  vendorName: string;
  purchaseOrderId: string;
  poNumber: string;
  vendorInvoiceNumber: string;
  billDate: string;
  dueDate: string;
  status: VendorBillStatus;
  subtotal: string;
  taxAmount: string;
  deductionAmount: string;
  grandTotal: string;
  amountPaid: string;
  balanceDue: string;
  matchStatus: VendorBillMatchStatus;
  varianceNotes: string | null;
  hasAttachment: boolean;
  attachmentOriginalName: string | null;
  createdByUserId: string;
  approvedByUserId: string | null;
  approvedAt: string | null;
  rowVersion: number;
  createdAt: string;
};

export type VendorBillDetail = VendorBillSummary & {
  vendorCode: string;
  projectTitle: string | null;
  lines: Array<{
    id: string;
    purchaseOrderLineId: string;
    goodsReceiptLineId: string | null;
    itemId: string;
    descriptionSnapshot: string;
    billedQuantity: string;
    billedUnitRate: string;
    poUnitRate: string;
    acceptedGrnQuantity: string;
    taxPercent: string;
    taxAmount: string;
    lineTotal: string;
  }>;
  payments: Array<{
    id: string;
    paymentNumber: string;
    paymentDate: string;
    paymentMethod: PaymentMethod;
    amount: string;
    referenceNumber: string | null;
    status: ReceiptStatus;
    recordedByUserId: string;
    verifiedByUserId: string | null;
    verifiedAt: string | null;
    notes: string | null;
    rowVersion: number;
  }>;
};

export type PoMatchingPreview = {
  purchaseOrder: {
    id: string;
    poNumber: string;
    vendorId: string;
    projectId: string | null;
    status: string;
  };
  lines: Array<{
    purchaseOrderLineId: string;
    lineNumber: number;
    itemId: string;
    itemCode: string;
    itemName: string;
    unitSymbol: string;
    orderedQty: string;
    poUnitRate: string;
    taxPercent: string;
    acceptedGrnQty: string;
    priorBilledQty: string;
    unbilledAcceptedQty: string;
  }>;
};

export type ProjectPnl = {
  projectId: string;
  projectNumber: string;
  projectTitle: string;
  currency: string;
  revenue: {
    originalContractValue: string;
    variationCostDelta: string;
    revisedContractValue: string;
    totalInvoiced: string;
    totalCreditNotes: string;
    netBilled: string;
    totalRetentionHeld: string;
    outstandingReceivables: string;
  };
  collections: {
    collectedCash: string;
    collectedNonCash: string;
    totalCollected: string;
    unallocatedAdvances: string;
    paymentPlan: {
      cashPercentage: string | null;
      nonCashPercentage: string | null;
      plannedCashAmount: string | null;
      plannedNonCashAmount: string | null;
      isProvisionalPlan: boolean;
    };
  };
  costs: {
    poCommitments: string;
    approvedVendorBills: string;
    vendorBillsPaid: string;
    unpaidVendorPayables: string;
    siteConsumedStockValue: string;
    siteConsumablePoCost?: string;
    siteConsumableMirCost?: string;
    projectMaterialCost?: string;
    consumablesSpent?: string;
    projectMiscAllowance?: string;
    approvedPettyExpenses: string;
    totalActualCost: string;
  };
  bundleCostVariances?: Array<{
    parentQuotationLineId: string;
    lineNumber: number;
    itemCode: string;
    itemName: string;
    bundlePricingMode: string;
    childCount: number;
    quotedRevenue: string;
    actualPoCost: string;
    actualMirCost: string;
    actualBundledCost: string;
    variance: string;
  }>;
  margins: {
    projectedGrossMargin: string;
    projectedMarginPercent: string;
    realizedGrossMargin: string;
    realizedMarginPercent: string;
  };
  billableMilestones: Array<{
    id: string;
    milestoneNumber: string;
    name: string;
    billingPercentage: string;
    billingStatus: string;
    billingReadyAt: string | null;
  }>;
};

export type TallyExportRun = {
  id: string;
  exportNumber: string;
  dateFrom: string;
  dateTo: string;
  exportFormat: TallyExportFormat;
  recordCountsJson: {
    invoices: number;
    creditNotes: number;
    receipts: number;
    cashReceipts: number;
    nonCashReceipts: number;
    vendorBills: number;
    vendorPayments: number;
  };
  fileChecksumSha256: string;
  generatedByUserId: string;
  generatedByName: string;
  createdAt: string;
};

// --- URL Helpers ---
export const invoicePdfUrl = (invoiceId: string) => `/api/v1/finance/invoices/${invoiceId}/pdf`;
export const creditNotePdfUrl = (creditNoteId: string) =>
  `/api/v1/finance/credit-notes/${creditNoteId}/pdf`;
export const receiptEvidenceUrl = (receiptId: string) =>
  `/api/v1/finance/receipts/${receiptId}/evidence`;
export const vendorBillAttachmentUrl = (billId: string) =>
  `/api/v1/finance/vendor-bills/${billId}/attachment`;
export const tallyExportDownloadUrl = (exportId: string) =>
  `/api/v1/finance/exports/tally/${exportId}/download`;

// --- Queries ---
export function invoicesQuery(params: {
  projectId?: string;
  status?: InvoiceStatus;
  search?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  direction?: 'asc' | 'desc';
}) {
  return queryOptions({
    queryKey: ['finance', 'invoices', params],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<
        ApiEnvelope<{
          items: CustomerInvoiceSummary[];
          total: number;
          page: number;
          pageSize: number;
        }>
      >('/finance/invoices', { params, signal });
      return response.data.data;
    },
  });
}

export function invoiceDetailQuery(invoiceId: string, enabled = true) {
  return queryOptions({
    queryKey: ['finance', 'invoices', 'detail', invoiceId],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ invoice: CustomerInvoiceDetail }>>(
        `/finance/invoices/${invoiceId}`,
        { signal },
      );
      return response.data.data.invoice;
    },
    enabled: Boolean(invoiceId) && enabled,
  });
}

export function projectCreditNotesQuery(projectId: string, enabled = true) {
  return queryOptions({
    queryKey: ['finance', 'credit-notes', projectId],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ creditNotes: CreditNoteItem[] }>>(
        `/finance/projects/${projectId}/credit-notes`,
        { signal },
      );
      return response.data.data.creditNotes;
    },
    enabled: Boolean(projectId) && enabled,
  });
}

export function receiptsQuery(params: {
  projectId?: string;
  paymentBucket?: PaymentBucket;
  status?: ReceiptStatus;
  search?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  direction?: 'asc' | 'desc';
}) {
  return queryOptions({
    queryKey: ['finance', 'receipts', params],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<
        ApiEnvelope<{
          items: CustomerReceipt[];
          total: number;
          page: number;
          pageSize: number;
        }>
      >('/finance/receipts', { params, signal });
      return response.data.data;
    },
  });
}

export function vendorBillsQuery(params: {
  projectId?: string;
  vendorId?: string;
  purchaseOrderId?: string;
  status?: VendorBillStatus;
  matchStatus?: VendorBillMatchStatus;
  search?: string;
  page?: number;
  pageSize?: number;
  sort?: string;
  direction?: 'asc' | 'desc';
}) {
  return queryOptions({
    queryKey: ['finance', 'vendor-bills', params],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<
        ApiEnvelope<{
          items: VendorBillSummary[];
          total: number;
          page: number;
          pageSize: number;
        }>
      >('/finance/vendor-bills', { params, signal });
      return response.data.data;
    },
  });
}

export function vendorBillDetailQuery(billId: string, enabled = true) {
  return queryOptions({
    queryKey: ['finance', 'vendor-bills', 'detail', billId],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ vendorBill: VendorBillDetail }>>(
        `/finance/vendor-bills/${billId}`,
        { signal },
      );
      return response.data.data.vendorBill;
    },
    enabled: Boolean(billId) && enabled,
  });
}

export function poMatchingPreviewQuery(purchaseOrderId: string, enabled = true) {
  return queryOptions({
    queryKey: ['finance', 'vendor-bills', 'po-preview', purchaseOrderId],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<PoMatchingPreview>>(
        `/finance/vendor-bills/po-preview/${purchaseOrderId}`,
        { signal },
      );
      return response.data.data;
    },
    enabled: Boolean(purchaseOrderId) && enabled,
  });
}

export function projectPnlQuery(projectId: string, enabled = true) {
  return queryOptions({
    queryKey: ['projects', projectId, 'finance', 'pnl'],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ pnl: ProjectPnl }>>(
        `/finance/projects/${projectId}/pnl`,
        { signal },
      );
      return response.data.data.pnl;
    },
    enabled: Boolean(projectId) && enabled,
  });
}

export function tallyExportsQuery(params: { page?: number; pageSize?: number } = {}) {
  return queryOptions({
    queryKey: ['finance', 'exports', 'tally', params],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<
        ApiEnvelope<{
          items: TallyExportRun[];
          total: number;
          page: number;
          pageSize: number;
        }>
      >('/finance/exports/tally', { params, signal });
      return response.data.data;
    },
  });
}

// --- Mutations ---
export async function createInvoice(input: {
  projectId: string;
  milestoneId?: string | null;
  invoiceDate: string;
  dueDate: string;
  discountAmount?: string;
  retentionAmount?: string;
  roundingAdjustment?: string;
  notes?: string | null;
  lines: Array<{
    description: string;
    hsnSacCode?: string | null;
    quantity: string;
    unitSymbol?: string;
    unitRate: string;
    taxPercent?: string;
  }>;
}) {
  const response = await apiClient.post<ApiEnvelope<{ invoice: CustomerInvoiceSummary }>>(
    '/finance/invoices',
    input,
  );
  return response.data.data.invoice;
}

export async function createInvoiceFromMilestone(
  milestoneId: string,
  input: {
    invoiceDate?: string;
    dueDate?: string;
    taxPercent?: string;
    taxLabel?: string | null;
    retentionAmount?: string;
    notes?: string | null;
    idempotencyKey?: string;
  } = {},
) {
  const response = await apiClient.post<ApiEnvelope<{ invoice: CustomerInvoiceSummary }>>(
    `/finance/invoices/from-milestone/${milestoneId}`,
    input,
  );
  return response.data.data.invoice;
}

export async function createInvoiceFromPaymentMilestone(
  projectId: string,
  rowId: string,
  input: {
    invoiceDate?: string;
    dueDate?: string;
    taxPercent?: string;
    taxLabel?: string | null;
    discountAmount?: string;
    retentionAmount?: string;
    roundingAdjustment?: string;
    hsnSacCode?: string | null;
    notes?: string | null;
    idempotencyKey: string;
  },
) {
  const response = await apiClient.post<ApiEnvelope<{ invoice: CustomerInvoiceSummary }>>(
    `/finance/projects/${projectId}/payment-milestones/${rowId}/invoice`,
    input,
  );
  return response.data.data.invoice;
}

export async function approveAndIssueInvoice(invoiceId: string, expectedVersion?: number) {
  const response = await apiClient.post<ApiEnvelope<{ invoice: CustomerInvoiceSummary }>>(
    `/finance/invoices/${invoiceId}/approve-and-issue`,
    { expectedVersion },
  );
  return response.data.data.invoice;
}

export async function createCreditNote(input: {
  invoiceId: string;
  creditDate: string;
  reason: string;
  subtotal: string;
  taxAmount?: string;
  issueImmediately?: boolean;
}) {
  const response = await apiClient.post<ApiEnvelope<{ creditNote: CreditNoteItem }>>(
    '/finance/credit-notes',
    input,
  );
  return response.data.data.creditNote;
}

export async function issueCreditNote(creditNoteId: string, expectedVersion?: number) {
  const response = await apiClient.post<ApiEnvelope<{ creditNote: CreditNoteItem }>>(
    `/finance/credit-notes/${creditNoteId}/issue`,
    { expectedVersion },
  );
  return response.data.data.creditNote;
}

export async function createReceipt(input: {
  projectId: string;
  paymentMethod: PaymentMethod;
  receiptDate: string;
  amount: string;
  referenceNumber?: string;
  notes?: string;
  evidenceFile?: File | null;
}) {
  const form = new FormData();
  form.append('projectId', input.projectId);
  form.append('paymentMethod', input.paymentMethod);
  form.append('receiptDate', input.receiptDate);
  form.append('amount', input.amount);
  if (input.referenceNumber?.trim()) form.append('referenceNumber', input.referenceNumber.trim());
  if (input.notes?.trim()) form.append('notes', input.notes.trim());
  if (input.evidenceFile) form.append('evidence', input.evidenceFile);

  const response = await apiClient.post<ApiEnvelope<{ receipt: CustomerReceipt }>>(
    '/finance/receipts',
    form,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  );
  return response.data.data.receipt;
}

export async function verifyReceipt(receiptId: string, expectedVersion?: number) {
  const response = await apiClient.post<ApiEnvelope<{ receipt: CustomerReceipt }>>(
    `/finance/receipts/${receiptId}/verify`,
    { expectedVersion },
  );
  return response.data.data.receipt;
}

export async function allocateReceipt(
  receiptId: string,
  input: {
    expectedVersion?: number;
    idempotencyKey?: string;
    allocations: Array<{ invoiceId: string; amount: string }>;
  },
) {
  const response = await apiClient.post<ApiEnvelope<{ receipt: CustomerReceipt }>>(
    `/finance/receipts/${receiptId}/allocate`,
    input,
  );
  return response.data.data.receipt;
}

export async function reverseReceipt(
  receiptId: string,
  input: { reversalReason: string; expectedVersion?: number },
) {
  const response = await apiClient.post<ApiEnvelope<{ receipt: CustomerReceipt }>>(
    `/finance/receipts/${receiptId}/reverse`,
    input,
  );
  return response.data.data.receipt;
}

export async function createVendorBill(input: {
  purchaseOrderId: string;
  vendorInvoiceNumber: string;
  billDate: string;
  dueDate: string;
  deductionAmount?: string;
  varianceNotes?: string;
  lines: Array<{
    purchaseOrderLineId: string;
    goodsReceiptLineId?: string | null;
    billedQuantity: string;
    billedUnitRate: string;
    taxPercent?: string;
  }>;
  attachmentFile?: File | null;
}) {
  const form = new FormData();
  form.append('purchaseOrderId', input.purchaseOrderId);
  form.append('vendorInvoiceNumber', input.vendorInvoiceNumber);
  form.append('billDate', input.billDate);
  form.append('dueDate', input.dueDate);
  if (input.deductionAmount) form.append('deductionAmount', input.deductionAmount);
  if (input.varianceNotes?.trim()) form.append('varianceNotes', input.varianceNotes.trim());
  form.append('lines', JSON.stringify(input.lines));
  if (input.attachmentFile) form.append('attachment', input.attachmentFile);

  const response = await apiClient.post<ApiEnvelope<{ bill: VendorBillSummary }>>(
    '/finance/vendor-bills',
    form,
    { headers: { 'Content-Type': 'multipart/form-data' } },
  );
  return response.data.data.bill;
}

export async function approveVendorBill(
  billId: string,
  input: { varianceNotes?: string; expectedVersion?: number },
) {
  const response = await apiClient.post<ApiEnvelope<{ vendorBill: VendorBillSummary }>>(
    `/finance/vendor-bills/${billId}/approve`,
    input,
  );
  return response.data.data.vendorBill;
}

export async function recordVendorPayment(input: {
  vendorBillId: string;
  paymentDate: string;
  paymentMethod: PaymentMethod;
  amount: string;
  referenceNumber?: string;
  notes?: string;
}) {
  const response = await apiClient.post<ApiEnvelope<{ vendorPayment: unknown }>>(
    '/finance/vendor-payments',
    input,
  );
  return response.data.data.vendorPayment;
}

export async function verifyVendorPayment(paymentId: string, expectedVersion?: number) {
  const response = await apiClient.post<ApiEnvelope<{ vendorPayment: unknown }>>(
    `/finance/vendor-payments/${paymentId}/verify`,
    { expectedVersion },
  );
  return response.data.data.vendorPayment;
}

export async function generateTallyExport(input: {
  dateFrom: string;
  dateTo: string;
  format: TallyExportFormat;
}) {
  const response = await apiClient.post<ApiEnvelope<{ exportRun: TallyExportRun }>>(
    '/finance/exports/tally',
    input,
  );
  return response.data.data.exportRun;
}
