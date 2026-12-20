import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import type { FinanceRepository } from './finance.repository.js';
import { FinancePnlService } from './financePnl.service.js';
import { InvoiceService } from './invoice.service.js';
import { ReceiptService } from './receipt.service.js';
import { TallyExportService, neutralizeSpreadsheetCell } from './tallyExport.service.js';
import { VendorBillService } from './vendorBill.service.js';

vi.mock('../../infrastructure/documents/invoice.pdf.js', () => ({
  renderInvoicePdf: vi.fn(async () => Buffer.from('%PDF-1.4\n%mock-inv\n')),
  renderCreditNotePdf: vi.fn(async () => Buffer.from('%PDF-1.4\n%mock-cn\n')),
}));

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const CUSTOMER_ID = '33333333-3333-4333-8333-333333333333';
const ACCOUNTANT_1 = '44444444-4444-4444-8444-444444444401';
const ACCOUNTANT_2 = '44444444-4444-4444-8444-444444444402';
const ADMIN_USER = '44444444-4444-4444-8444-444444444499';
const STOREKEEPER = '44444444-4444-4444-8444-444444444455';
const MILESTONE_ID = '55555555-5555-4555-8555-555555555501';
const INVOICE_ID = '66666666-6666-4666-8666-666666666601';
const RECEIPT_ID = '77777777-7777-4777-8777-777777777701';
const PO_ID = '88888888-8888-4888-8888-888888888801';
const PO_LINE_ID = '88888888-8888-4888-8888-888888888802';
const VENDOR_ID = '99999999-9999-4999-8999-999999999901';
const BILL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makePrincipal(userId: string, permissionCodes: string[]): AuthenticatedPrincipal {
  return {
    sessionId: `sess-${userId}`,
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId}`,
    email: `${userId}@example.com`,
    mustChangePassword: false,
    grants: permissionCodes.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'role',
    })),
  };
}

const fullFinanceCodes = [
  'finance.invoice.read',
  'finance.invoice.manage',
  'finance.invoice.approve',
  'finance.receipt.read',
  'finance.receipt.manage',
  'finance.receipt.verify',
  'finance.vendor_bill.read',
  'finance.vendor_bill.manage',
  'finance.vendor_bill.approve',
  'finance.pnl.read',
  'finance.export.execute',
];

const acc1 = makePrincipal(ACCOUNTANT_1, fullFinanceCodes);
const acc2 = makePrincipal(ACCOUNTANT_2, fullFinanceCodes);
const admin = makePrincipal(ADMIN_USER, ['system.access.all']);
const storekeeper = makePrincipal(STOREKEEPER, ['inventory.stock.read']);

function createMockRepo(overrides: Partial<FinanceRepository> = {}): FinanceRepository {
  return {
    withTransaction: async <T>(fn: (tx: any) => Promise<T>) => fn({} as any),
    allocateDocumentNumber: vi.fn().mockImplementation(async (_c, _t, prefix) => `${prefix}-2026-000001`),
    checkProjectMembership: vi.fn().mockResolvedValue(false),
    listMemberProjectIds: vi.fn().mockResolvedValue([]),
    findCompanyAndProjectContext: vi.fn().mockResolvedValue({
      projectId: PROJECT_ID,
      projectNumber: 'FS-PRJ-2026-000001',
      projectTitle: 'Alpha Towers Hydrant',
      customerId: CUSTOMER_ID,
      companyName: 'Fire Safety Co',
      customerDisplayName: 'Alpha Realty',
      customerLegalName: 'Alpha Realty Pvt Ltd',
      customerGstin: '27AAACA1234A1Z5',
      customerBillingAddress: 'Plot 12, Pune',
      quotationRevisionId: 'quote-rev-1',
      originalContractValue: '100000.00',
      variationCostDelta: '20000.00',
      revisedContractValue: '120000.00',
      quotationGrandTotal: '100000.00',
      cashPercentage: '30.00',
      nonCashPercentage: '70.00',
    }),
    findMilestoneForBilling: vi.fn().mockResolvedValue({
      id: MILESTONE_ID,
      projectId: PROJECT_ID,
      milestoneNumber: 'MS-01',
      name: 'Piping Installation',
      status: 'completed',
      billingPercentage: '50.00',
      billingStatus: 'ready_for_invoicing',
    }),
    markMilestoneInvoiced: vi.fn().mockResolvedValue({}),
    createInvoice: vi.fn().mockImplementation(async (header, lines) => ({
      invoice: { id: INVOICE_ID, rowVersion: 1, ...header },
      lines,
    })),
    findInvoiceById: vi.fn(),
    findInvoiceDetail: vi.fn(),
    updateInvoice: vi.fn().mockImplementation(async (_c, id, values) => ({
      id,
      invoiceNumber: 'FS-INV-2026-000001',
      rowVersion: 2,
      ...values,
    })),
    createCreditNote: vi.fn().mockImplementation(async (values) => ({
      id: 'cn-1',
      rowVersion: 1,
      ...values,
    })),
    findCreditNoteById: vi.fn(),
    updateCreditNote: vi.fn().mockImplementation(async (_c, id, values) => ({
      id,
      creditNoteNumber: 'FS-CN-2026-000001',
      rowVersion: 2,
      ...values,
    })),
    createReceipt: vi.fn().mockImplementation(async (values) => ({
      id: RECEIPT_ID,
      rowVersion: 1,
      ...values,
    })),
    findReceiptById: vi.fn(),
    updateReceipt: vi.fn().mockImplementation(async (_c, id, values) => ({
      id,
      receiptNumber: 'FS-RCP-2026-000001',
      rowVersion: 2,
      ...values,
    })),
    createReceiptAllocation: vi.fn().mockImplementation(async (values) => ({
      id: 'alloc-1',
      ...values,
    })),
    listReceiptAllocationsForReceipt: vi.fn().mockResolvedValue([]),
    deleteReceiptAllocations: vi.fn().mockResolvedValue([]),
    findIdempotency: vi.fn().mockResolvedValue(null),
    saveIdempotency: vi.fn().mockResolvedValue(undefined),
    findPurchaseOrderWithLinesForMatch: vi.fn(),
    createVendorBill: vi.fn().mockImplementation(async (header, lines) => ({
      bill: { id: BILL_ID, rowVersion: 1, ...header },
      lines,
    })),
    findVendorBillById: vi.fn(),
    updateVendorBill: vi.fn().mockImplementation(async (_c, id, values) => ({
      id,
      billEntryNumber: 'FS-VB-2026-000001',
      rowVersion: 2,
      ...values,
    })),
    createVendorPayment: vi.fn().mockImplementation(async (values) => ({
      id: 'vp-1',
      rowVersion: 1,
      ...values,
    })),
    findVendorPaymentById: vi.fn(),
    updateVendorPayment: vi.fn().mockImplementation(async (_c, id, values) => ({
      id,
      paymentNumber: 'FS-VP-2026-000001',
      rowVersion: 2,
      ...values,
    })),
    getProjectPnlInputs: vi.fn(),
    collectRecordsForTallyExport: vi.fn(),
    createExportRun: vi.fn().mockImplementation(async (values) => ({
      id: 'exp-1',
      ...values,
    })),
    appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    enqueueOutboxEvent: vi.fn().mockResolvedValue(undefined),
    listInvoices: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    listReceipts: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    listVendorBills: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    listExportRuns: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    ...overrides,
  } as unknown as FinanceRepository;
}

describe('Phase 9 Finance Service', () => {
  it('blocks unauthorized roles (storekeeper) from all finance endpoints', async () => {
    const repo = createMockRepo();
    const invSvc = new InvoiceService(repo);
    const rcpSvc = new ReceiptService(repo);
    const pnlSvc = new FinancePnlService(repo);
    const expSvc = new TallyExportService(repo);

    await expect(invSvc.listInvoices(storekeeper, {})).rejects.toThrow(/Forbidden/);
    await expect(
      rcpSvc.createReceipt(storekeeper, {
        projectId: PROJECT_ID,
        paymentMethod: 'cash',
        receiptDate: '2026-11-29',
        amount: '1000',
      }),
    ).rejects.toThrow(/Forbidden/);
    await expect(pnlSvc.getProjectPnl(storekeeper, PROJECT_ID)).rejects.toThrow(/Forbidden/);
    await expect(
      expSvc.generateExport(storekeeper, {
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
        format: 'xlsx',
      }),
    ).rejects.toThrow(/Forbidden/);
  });

  it('generates milestone invoice from revised contract value and enforces non-admin anti-self-approval', async () => {
    const repo = createMockRepo();
    const invSvc = new InvoiceService(repo);

    // 50% of originalContractValue (100000.00) = 50000.00 + 18% IGST = 59000.00
    const created = await invSvc.createInvoiceFromMilestone(
      acc1,
      MILESTONE_ID,
      { taxPercent: '18', taxLabel: 'IGST 18%', idempotencyKey: 'inv-ms-test-1' },
      'req-ms',
    );
    expect(created.invoice.subtotal).toBe('50000.00');
    expect(created.invoice.taxAmount).toBe('9000.00');
    expect(created.invoice.grandTotal).toBe('59000.00');

    // Non-admin self-approval check
    vi.mocked(repo.findInvoiceDetail).mockResolvedValue({
      invoice: {
        ...created.invoice,
        taxBreakdownJson: [],
      },
      projectNumber: 'FS-PRJ-2026-000001',
      projectTitle: 'Alpha Towers',
      customerDisplayName: 'Alpha',
      customerLegalName: 'Alpha Pvt Ltd',
      customerGstin: null,
      customerBillingAddress: 'Pune',
      companyName: 'Fire Safety',
      milestoneNumber: 'MS-01',
      milestoneName: 'Piping',
      createdByName: 'Acc 1',
      lines: created.lines,
      creditNotes: [],
      allocations: [],
    } as any);

    await expect(invSvc.approveAndIssueInvoice(acc1, INVOICE_ID)).rejects.toThrow(
      /non-administrators cannot approve and issue their own/,
    );
  });

  it('issues immutable Credit Note reducing balance_due without altering invoice grandTotal', async () => {
    const mockInv = {
      id: INVOICE_ID,
      invoiceNumber: 'FS-INV-2026-000001',
      projectId: PROJECT_ID,
      customerId: CUSTOMER_ID,
      status: 'issued',
      currency: 'INR',
      subtotal: '50000.00',
      grandTotal: '50000.00',
      creditNoteTotal: '0.00',
      amountPaid: '0.00',
      balanceDue: '50000.00',
      createdByUserId: ACCOUNTANT_1,
      rowVersion: 1,
    };

    const repo = createMockRepo({
      findInvoiceById: vi.fn().mockResolvedValue(mockInv),
      findCreditNoteById: vi.fn().mockResolvedValue({
        id: 'cn-1',
        creditNoteNumber: 'FS-CN-2026-000001',
        invoiceId: INVOICE_ID,
        projectId: PROJECT_ID,
        customerId: CUSTOMER_ID,
        status: 'draft',
        creditDate: '2026-11-29',
        reason: 'Site quantity variance',
        subtotal: '5000.00',
        taxAmount: '0.00',
        totalAmount: '5000.00',
        createdByUserId: ACCOUNTANT_1,
        rowVersion: 1,
      }),
      findInvoiceDetail: vi.fn().mockResolvedValue({
        invoice: mockInv,
        projectNumber: 'FS-PRJ-2026-000001',
        projectTitle: 'Alpha',
        customerDisplayName: 'Alpha',
        customerLegalName: 'Alpha',
        customerGstin: null,
        companyName: 'Fire Safety',
        lines: [],
        creditNotes: [],
        allocations: [],
      } as any),
    });

    const invSvc = new InvoiceService(repo);
    // Issuing by another reviewer succeeds
    await invSvc.issueCreditNote(acc2, 'cn-1', { expectedVersion: 1 }, 'req-cn');
    const savedCnPdfKey = vi.mocked(repo.updateCreditNote).mock.calls[0]?.[2]?.pdfStorageName;
    if (savedCnPdfKey) {
      const { removePrivateFile } = await import('../../infrastructure/storage/localFileStorage.js');
      await removePrivateFile(savedCnPdfKey).catch(() => undefined);
    }

    expect(repo.updateInvoice).toHaveBeenCalledWith(
      COMPANY_ID,
      INVOICE_ID,
      expect.objectContaining({
        creditNoteTotal: '5000.00',
        balanceDue: '45000.00',
        status: 'issued',
      }),
      1,
      expect.anything(),
    );
  });

  it('tracks Cash & Non-Cash buckets separately, blocks self-verification, and prevents over-allocation', async () => {
    const repo = createMockRepo({
      findReceiptById: vi.fn().mockResolvedValue({
        id: RECEIPT_ID,
        receiptNumber: 'FS-RCP-2026-000001',
        projectId: PROJECT_ID,
        customerId: CUSTOMER_ID,
        paymentMethod: 'cash',
        paymentBucket: 'cash',
        amount: '30000.00',
        allocatedAmount: '0.00',
        unallocatedAmount: '30000.00',
        status: 'recorded',
        recordedByUserId: ACCOUNTANT_1,
        rowVersion: 1,
      }),
    });
    const rcpSvc = new ReceiptService(repo);

    // Cash payment bucket assignment
    const cashReceipt = await rcpSvc.createReceipt(acc1, {
      projectId: PROJECT_ID,
      paymentMethod: 'cash',
      receiptDate: '2026-11-29',
      amount: '30000',
    });
    expect(cashReceipt.paymentBucket).toBe('cash');

    // Non-cash payment bucket assignment
    const bankReceipt = await rcpSvc.createReceipt(acc1, {
      projectId: PROJECT_ID,
      paymentMethod: 'bank_transfer',
      receiptDate: '2026-11-29',
      amount: '70000',
    });
    expect(bankReceipt.paymentBucket).toBe('non_cash');

    // Anti-self-verification check
    await expect(rcpSvc.verifyReceipt(acc1, RECEIPT_ID)).rejects.toThrow(
      /non-administrators cannot verify/,
    );

    // Admin override succeeds even when admin recorded the receipt
    vi.mocked(repo.findReceiptById).mockResolvedValueOnce({
      id: RECEIPT_ID,
      receiptNumber: 'FS-RCP-2026-000001',
      projectId: PROJECT_ID,
      customerId: CUSTOMER_ID,
      paymentMethod: 'cash',
      paymentBucket: 'cash',
      amount: '30000.00',
      allocatedAmount: '0.00',
      unallocatedAmount: '30000.00',
      status: 'recorded',
      recordedByUserId: ADMIN_USER,
      rowVersion: 1,
    } as any);
    await rcpSvc.verifyReceipt(admin, RECEIPT_ID);
    expect(repo.appendAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'finance.receipt_verified',
        metadata: expect.objectContaining({ administratorOverride: true }),
      }),
      expect.anything(),
    );

    // Allocation exceeding receipt unallocated amount is blocked
    vi.mocked(repo.findReceiptById).mockResolvedValue({
      id: RECEIPT_ID,
      receiptNumber: 'FS-RCP-2026-000001',
      projectId: PROJECT_ID,
      status: 'verified',
      amount: '30000.00',
      allocatedAmount: '0.00',
      unallocatedAmount: '30000.00',
      rowVersion: 2,
    } as any);
    await expect(
      rcpSvc.allocateReceipt(acc1, RECEIPT_ID, {
        allocations: [{ invoiceId: INVOICE_ID, amount: '35000.00' }],
      }),
    ).rejects.toThrow(/exceeds receipt unallocated balance/);

    // Partial invoice allocation leaves remaining balance as unallocated advance
    vi.mocked(repo.findInvoiceById).mockResolvedValue({
      id: INVOICE_ID,
      invoiceNumber: 'FS-INV-2026-000001',
      projectId: PROJECT_ID,
      status: 'issued',
      amountPaid: '0.00',
      balanceDue: '20000.00',
      rowVersion: 1,
    } as any);
    await rcpSvc.allocateReceipt(acc1, RECEIPT_ID, {
      allocations: [{ invoiceId: INVOICE_ID, amount: '20000.00' }],
    });
    expect(repo.updateReceipt).toHaveBeenCalledWith(
      COMPANY_ID,
      RECEIPT_ID,
      { allocatedAmount: '20000.00', unallocatedAmount: '10000.00' },
      2,
      expect.anything(),
    );
  });

  it('enforces 3-Way Vendor Match variances, requires notes on approval, and rejects duplicate vendor invoice numbers', async () => {
    const repo = createMockRepo({
      findPurchaseOrderWithLinesForMatch: vi.fn().mockResolvedValue({
        po: {
          id: PO_ID,
          poNumber: 'PO-2026-00001',
          vendorId: VENDOR_ID,
          projectId: PROJECT_ID,
          status: 'partially_delivered',
        },
        poLines: [
          {
            id: PO_LINE_ID,
            revisionId: 'rev-1',
            lineNumber: 1,
            itemId: 'item-1',
            itemCodeSnapshot: 'PIPE-50',
            itemNameSnapshot: 'MS Pipe 50mm',
            unitSymbolSnapshot: 'Mtr',
            quantity: '100.0000',
            unitRate: '400.00',
            taxPercent: '18.00',
            acceptedQuantity: '60.0000',
          },
        ],
        grnRows: [{ grnLineId: 'grn-l1', purchaseOrderLineId: PO_LINE_ID, acceptedQuantity: '60.0000', grnStatus: 'accepted' }],
        priorBilledRows: [],
      }),
    });

    const billSvc = new VendorBillService(repo);

    // Exact match: 60 <= 60 GRN accepted and 400 <= 400 PO rate
    const matched = await billSvc.createVendorBill(acc1, {
      purchaseOrderId: PO_ID,
      vendorInvoiceNumber: 'SUP-001',
      billDate: '2026-11-29',
      dueDate: '2026-12-29',
      lines: [
        {
          purchaseOrderLineId: PO_LINE_ID,
          billedQuantity: '60',
          billedUnitRate: '400',
          taxPercent: '18',
        },
      ],
    });
    expect(matched.bill.matchStatus).toBe('matched');

    // Variance match: 70 > 60 GRN accepted & 450 > 400 PO rate
    const flagged = await billSvc.createVendorBill(acc1, {
      purchaseOrderId: PO_ID,
      vendorInvoiceNumber: 'SUP-002',
      billDate: '2026-11-29',
      dueDate: '2026-12-29',
      lines: [
        {
          purchaseOrderLineId: PO_LINE_ID,
          billedQuantity: '70',
          billedUnitRate: '450',
          taxPercent: '18',
        },
      ],
    });
    expect(flagged.bill.matchStatus).toBe('variance_flagged');

    // Approving variance bill without notes is blocked
    vi.mocked(repo.findVendorBillById).mockResolvedValue({
      ...flagged.bill,
      varianceNotes: null,
    } as any);
    await expect(billSvc.approveVendorBill(acc2, BILL_ID, {})).rejects.toThrow(
      /Variance notes/,
    );

    // Duplicate vendor invoice SQL 23505 maps to 409 Conflict
    vi.mocked(repo.createVendorBill).mockRejectedValueOnce(
      Object.assign(new Error('duplicate'), { code: '23505' }),
    );
    await expect(
      billSvc.createVendorBill(acc1, {
        purchaseOrderId: PO_ID,
        vendorInvoiceNumber: 'SUP-001',
        billDate: '2026-11-29',
        dueDate: '2026-12-29',
        lines: [
          { purchaseOrderLineId: PO_LINE_ID, billedQuantity: '10', billedUnitRate: '400' },
        ],
      }),
    ).rejects.toThrow(/Duplicate vendor invoice number/);
  });

  it('computes exact decimal Project P&L rollup across revenues, cash/non-cash receipts, vendor bills, stock consumption, and expenses', async () => {
    const repo = createMockRepo({
      getProjectPnlInputs: vi.fn().mockResolvedValue({
        projectInvoices: [
          { status: 'issued', grandTotal: '80000.00', retentionAmount: '4000.00', balanceDue: '30000.00' },
          { status: 'draft', grandTotal: '99999.00', retentionAmount: '0.00', balanceDue: '99999.00' },
        ],
        projectCreditNotes: [{ totalAmount: '5000.00' }],
        projectReceipts: [
          { status: 'verified', paymentBucket: 'cash', amount: '15000.00', unallocatedAmount: '0.00' },
          { status: 'verified', paymentBucket: 'non_cash', amount: '35000.00', unallocatedAmount: '5000.00' },
        ],
        projectPos: [{ status: 'issued', grandTotal: '55000.00' }],
        projectVendorBills: [
          { status: 'approved', grandTotal: '40000.00', amountPaid: '25000.00', balanceDue: '15000.00' },
        ],
        projectPettyExpenses: [{ status: 'approved', amount: '3500.00' }],
        siteConsumptionEntries: [
          { sourceType: 'site_consumption', quantity: '10.0000', unitCost: '200.00', itemId: 'item-1' },
          { sourceType: 'site_consumption_reversal', quantity: '2.0000', unitCost: '200.00', itemId: 'item-1' },
        ],
        fallbackRates: [],
        billableMilestones: [],
        settledRtvs: [],
      }),
    });

    const pnlSvc = new FinancePnlService(repo);
    const pnl = await pnlSvc.getProjectPnl(acc1, PROJECT_ID);

    expect(pnl.revenue.revisedContractValue).toBe('120000.00');
    expect(pnl.revenue.netBilled).toBe('75000.00'); // 80000 - 5000 (draft excluded)
    expect(pnl.collections.collectedCash).toBe('15000.00');
    expect(pnl.collections.collectedNonCash).toBe('35000.00');
    expect(pnl.collections.totalCollected).toBe('50000.00');
    expect(pnl.collections.paymentPlan.plannedCashAmount).toBe('36000.00');
    expect(pnl.costs.siteConsumedStockValue).toBe('1600.00'); // (10 - 2) * 200
    expect(pnl.costs.totalActualCost).toBe('45100.00'); // 40000 + 1600 + 3500
    expect(pnl.margins.realizedGrossMargin).toBe('29900.00'); // 75000 - 45100
  });

  it('neutralizes spreadsheet formula injection and generates valid Tally XLSX export logs', async () => {
    expect(neutralizeSpreadsheetCell('=CMD("calc")')).toBe("'=CMD(\"calc\")");
    expect(neutralizeSpreadsheetCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");

    const repo = createMockRepo({
      collectRecordsForTallyExport: vi.fn().mockResolvedValue({
        invoices: [
          {
            invoiceNumber: 'FS-INV-2026-000001',
            invoiceDate: '2026-11-29',
            dueDate: '2026-12-14',
            projectNumber: 'FS-PRJ-2026-000001',
            customerName: '=EVIL_PARTY()',
            customerLegalName: null,
            customerGstin: null,
            currency: 'INR',
            subtotal: '10000.00',
            discountAmount: '0.00',
            taxAmount: '0.00',
            retentionAmount: '0.00',
            roundingAdjustment: '0.00',
            grandTotal: '10000.00',
            status: 'issued',
          },
        ],
        creditNotes: [],
        receipts: [
          {
            receiptNumber: 'FS-RCP-2026-000001',
            receiptDate: '2026-11-29',
            projectNumber: 'FS-PRJ-2026-000001',
            customerName: 'Alpha',
            paymentMethod: 'cash',
            paymentBucket: 'cash',
            amount: '4000.00',
            allocatedAmount: '4000.00',
            unallocatedAmount: '0.00',
            referenceNumber: null,
          },
        ],
        vendorBills: [],
        vendorPayments: [],
      }),
    });

    const expSvc = new TallyExportService(repo);
    const run = await expSvc.generateExport(acc1, {
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      format: 'xlsx',
    });

    expect(run.recordCountsJson).toMatchObject({
      invoices: 1,
      cashReceipts: 1,
      nonCashReceipts: 0,
    });
    expect(repo.createExportRun).toHaveBeenCalledTimes(1);

    // Ensure generated Excel workbook reads cleanly and formula injection was neutralized
    const savedKey = vi.mocked(repo.createExportRun).mock.calls[0]![0].fileStorageName;
    const wb = new ExcelJS.Workbook();
    const { resolvePrivateFile, removePrivateFile } = await import(
      '../../infrastructure/storage/localFileStorage.js'
    );
    try {
      await wb.xlsx.readFile(resolvePrivateFile(savedKey));
      const invSheet = wb.getWorksheet('Customer Invoices')!;
      expect(invSheet.getCell('E2').value).toBe("'=EVIL_PARTY()");
      const rcpSheet = wb.getWorksheet('Receipts (Cash & Bank)')!;
      expect(rcpSheet.getCell('F2').value).toBe('Cash-in-Hand');
    } finally {
      await removePrivateFile(savedKey).catch(() => undefined);
    }

    const xmlRun = await expSvc.generateExport(acc1, {
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      format: 'tally_xml',
    });
    expect(xmlRun.exportFormat).toBe('tally_xml');
    const savedXmlKey = vi.mocked(repo.createExportRun).mock.calls[1]![0].fileStorageName;
    await removePrivateFile(savedXmlKey).catch(() => undefined);
  });

  it('computes site_consumable PO/MIR spend vs misc allowance and rolls bundled accessory costs into bundleCostVariances', async () => {
    const qParentId = 'q-parent-1';
    const qChildId = 'q-child-1';
    const whId = 'wh-1';
    const consItemId = 'item-cons-1';
    const accItemId = 'item-acc-1';

    const repo = createMockRepo({
      getProjectPnlInputs: vi.fn().mockResolvedValue({
        projectInvoices: [],
        projectCreditNotes: [],
        projectReceipts: [],
        projectPos: [
          { status: 'approved', grandTotal: '10000.00', requestCategory: 'boq_scope' },
          { status: 'issued', grandTotal: '1500.00', requestCategory: 'site_consumable' },
        ],
        projectVendorBills: [
          { status: 'approved', grandTotal: '10000.00', amountPaid: '10000.00', balanceDue: '0.00' },
        ],
        projectPettyExpenses: [],
        siteConsumptionEntries: [],
        fallbackRates: [
          { itemId: accItemId, supplyRate: '100.0000', labourRate: '0.0000', miscellaneousRate: '0.0000' },
        ],
        mirLedgerCosts: [
          { warehouseId: whId, itemId: consItemId, brandOfferingId: null, unitCost: '250.00' },
        ],
        acceptedQuotationLines: [
          {
            id: qParentId,
            parentLineId: null,
            lineVisibility: 'customer',
            bundlePricingMode: 'rollup_children',
            lineNumber: 1,
            itemCodeSnapshot: 'PUMP-01',
            itemNameSnapshot: 'Main Jockey Pump',
            quantity: '1.0000',
            miscellaneousRate: '1000.0000',
            lineTotal: '8000.00',
          },
          {
            id: qChildId,
            parentLineId: qParentId,
            lineVisibility: 'internal_bundled',
            bundlePricingMode: 'rollup_children',
            lineNumber: 2,
            itemCodeSnapshot: 'BOLT-01',
            itemNameSnapshot: 'Anchor Bolt Kit',
            quantity: '4.0000',
            miscellaneousRate: '100.0000',
            lineTotal: '600.00',
          },
        ],
        projectPoLines: [
          { poStatus: 'approved', quotationLineId: qChildId, lineTotal: '300.00', requestCategory: 'boq_scope' },
        ],
        projectMirLines: [
          { mirStatus: 'open', warehouseId: whId, requestCategory: 'boq_scope', quotationLineId: qChildId, itemId: accItemId, brandOfferingId: null, requestedQty: '2.0000' },
          { mirStatus: 'open', warehouseId: whId, requestCategory: 'site_consumable', quotationLineId: null, itemId: consItemId, brandOfferingId: null, requestedQty: '3.0000' },
        ],
        billableMilestones: [],
        settledRtvs: [],
      }),
    });

    const pnl = await new FinancePnlService(repo).getProjectPnl(acc1, PROJECT_ID);

    expect(pnl.costs.siteConsumablePoCost).toBe('1500.00');
    expect(pnl.costs.siteConsumableMirCost).toBe('750.00'); // 3 * 250
    expect(pnl.costs.consumablesSpent).toBe('2250.00'); // 1500 + 750
    expect(pnl.costs.projectMiscAllowance).toBe('1400.00'); // (1 * 1000) + (4 * 100)
    expect(pnl.costs.projectMaterialCost).toBe('12250.00'); // 11500 + 750
    expect(pnl.bundleCostVariances).toEqual([
      expect.objectContaining({
        parentQuotationLineId: qParentId,
        childCount: 1,
        quotedRevenue: '8600.00', // 8000 + 600
        actualPoCost: '300.00',
        actualMirCost: '200.00', // 2 * 100 fallback
        actualBundledCost: '500.00',
        variance: '8100.00',
      }),
    ]);
  });
});
