import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import { AppError, NotFoundError } from '../../core/errors/appError.js';
import { escapeHtml } from '../../infrastructure/documents/purchaseOrder.template.js';
import { resolvePrivateDocumentPath } from '../../infrastructure/storage/folderResolver.js';
import {
  removePrivateFile,
  resolvePrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { FinanceRepository } from './finance.repository.js';
import {
  createTallyExportSchema,
  listTallyExportsQuerySchema,
} from './finance.schemas.js';
import { assertFinancePermission } from './financeScope.js';

export function neutralizeSpreadsheetCell(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const safe = neutralizeSpreadsheetCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function escapeXml(value: string | number | null | undefined): string {
  return escapeHtml(value == null ? '' : String(value));
}

function tallyVoucherXml(params: {
  voucherType: string;
  date: string;
  voucherNumber: string;
  partyLedger: string;
  contraLedger: string;
  amount: string;
  narration: string;
}) {
  const tallyDate = params.date.replace(/-/g, '');
  return `      <TALLYMESSAGE xmlns:UDF="TallyUDF">
        <VOUCHER VCHTYPE="${escapeXml(params.voucherType)}" ACTION="Create">
          <DATE>${escapeXml(tallyDate)}</DATE>
          <VOUCHERTYPENAME>${escapeXml(params.voucherType)}</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${escapeXml(params.voucherNumber)}</VOUCHERNUMBER>
          <PARTYLEDGERNAME>${escapeXml(params.partyLedger)}</PARTYLEDGERNAME>
          <NARRATION>${escapeXml(params.narration)}</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(params.partyLedger)}</LEDGERNAME>
            <AMOUNT>${escapeXml(params.amount)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(params.contraLedger)}</LEDGERNAME>
            <AMOUNT>-${escapeXml(params.amount)}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>`;
}

export class TallyExportService {
  constructor(private readonly repo: FinanceRepository) {}

  async listExportRuns(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    assertFinancePermission(principal, 'finance.export.execute');
    const query = listTallyExportsQuerySchema.parse(rawQuery);
    const res = await this.repo.listExportRuns(
      principal.companyId,
      query.pageSize,
      (query.page - 1) * query.pageSize,
    );
    return {
      items: res.items,
      total: res.total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async generateExport(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'tally-export',
  ) {
    assertFinancePermission(principal, 'finance.export.execute');
    const parsed = createTallyExportSchema.parse(payload);
    if (parsed.dateTo < parsed.dateFrom) {
      throw new AppError('VALIDATION_ERROR', 'End date cannot precede start date.', 422);
    }

    const data = await this.repo.collectRecordsForTallyExport(
      principal.companyId,
      parsed.dateFrom,
      parsed.dateTo,
    );

    const recordCounts = {
      invoices: data.invoices.length,
      creditNotes: data.creditNotes.length,
      receipts: data.receipts.length,
      cashReceipts: data.receipts.filter((r) => r.paymentBucket === 'cash').length,
      nonCashReceipts: data.receipts.filter((r) => r.paymentBucket === 'non_cash').length,
      vendorBills: data.vendorBills.length,
      vendorPayments: data.vendorPayments.length,
    };

    let bytes: Buffer;
    let ext: string;

    if (parsed.format === 'xlsx') {
      ext = 'xlsx';
      const workbook = new ExcelJS.Workbook();
      workbook.creator = activeCompanyProfile.defaults.defaultErpName;
      workbook.created = new Date();

      const addSheet = (
        name: string,
        headers: string[],
        rows: Array<Array<string | number | null | undefined>>,
      ) => {
        const sheet = workbook.addWorksheet(name, {
          views: [{ state: 'frozen', ySplit: 1 }],
        });
        sheet.addRow(headers);
        sheet.getRow(1).font = { bold: true };
        for (const row of rows) {
          sheet.addRow(row.map((cell) => neutralizeSpreadsheetCell(cell)));
        }
        sheet.columns.forEach((col) => {
          col.width = 20;
        });
      };

      addSheet(
        'Summary',
        ['Period From', 'Period To', 'Invoices', 'Credit Notes', 'Receipts (Cash)', 'Receipts (Non-Cash)', 'Vendor Bills', 'Vendor Payments'],
        [[
          parsed.dateFrom,
          parsed.dateTo,
          recordCounts.invoices,
          recordCounts.creditNotes,
          recordCounts.cashReceipts,
          recordCounts.nonCashReceipts,
          recordCounts.vendorBills,
          recordCounts.vendorPayments,
        ]],
      );

      addSheet(
        'Customer Invoices',
        ['Invoice No', 'Date', 'Due Date', 'Project', 'Customer', 'GSTIN', 'Currency', 'Subtotal', 'Discount', 'Tax', 'Retention', 'Rounding', 'Grand Total', 'Status'],
        data.invoices.map((i) => [
          i.invoiceNumber,
          i.invoiceDate,
          i.dueDate,
          i.projectNumber,
          i.customerLegalName || i.customerName,
          i.customerGstin || '',
          i.currency,
          i.subtotal,
          i.discountAmount,
          i.taxAmount,
          i.retentionAmount,
          i.roundingAdjustment,
          i.grandTotal,
          i.status,
        ]),
      );

      addSheet(
        'Credit Notes',
        ['Credit Note No', 'Date', 'Against Invoice', 'Project', 'Customer', 'Reason', 'Subtotal', 'Tax', 'Total Amount'],
        data.creditNotes.map((c) => [
          c.creditNoteNumber,
          c.creditDate,
          c.invoiceNumber,
          c.projectNumber,
          c.customerName,
          c.reason,
          c.subtotal,
          c.taxAmount,
          c.totalAmount,
        ]),
      );

      addSheet(
        'Receipts (Cash & Bank)',
        ['Receipt No', 'Date', 'Project', 'Customer', 'Method', 'Tally Bucket / Ledger', 'Amount', 'Allocated', 'Unallocated Advance', 'Reference No'],
        data.receipts.map((r) => [
          r.receiptNumber,
          r.receiptDate,
          r.projectNumber,
          r.customerName,
          r.paymentMethod,
          r.paymentBucket === 'cash' ? 'Cash-in-Hand' : 'Bank / Non-Cash Ledger',
          r.amount,
          r.allocatedAmount,
          r.unallocatedAmount,
          r.referenceNumber || '',
        ]),
      );

      addSheet(
        'Vendor Bills',
        ['Entry No', 'Vendor Invoice No', 'Bill Date', 'Due Date', 'Vendor', 'Vendor GSTIN', 'PO Number', 'Project', 'Subtotal', 'Tax', 'Deduction', 'Grand Total', '3-Way Match'],
        data.vendorBills.map((b) => [
          b.billEntryNumber,
          b.vendorInvoiceNumber,
          b.billDate,
          b.dueDate,
          b.vendorName,
          b.vendorGstin || '',
          b.poNumber,
          b.projectNumber || 'Direct/Store',
          b.subtotal,
          b.taxAmount,
          b.deductionAmount,
          b.grandTotal,
          b.matchStatus,
        ]),
      );

      addSheet(
        'Vendor Payments',
        ['Payment No', 'Date', 'Bill Entry No', 'Vendor Invoice No', 'Vendor', 'Method', 'Ledger Tag', 'Amount', 'Reference No'],
        data.vendorPayments.map((p) => [
          p.paymentNumber,
          p.paymentDate,
          p.billEntryNumber,
          p.vendorInvoiceNumber,
          p.vendorName,
          p.paymentMethod,
          p.paymentMethod === 'cash' ? 'Cash-in-Hand' : 'Bank / Non-Cash Ledger',
          p.amount,
          p.referenceNumber || '',
        ]),
      );

      const raw = await workbook.xlsx.writeBuffer();
      bytes = Buffer.from(raw);
    } else if (parsed.format === 'csv') {
      ext = 'csv';
      const lines: string[] = [];
      lines.push(
        [
          'RecordType',
          'DocumentNo',
          'Date',
          'ProjectNo',
          'PartyName',
          'PaymentBucketOrMethod',
          'Amount',
          'TaxAmount',
          'ReferenceOrInvoice',
        ]
          .map(escapeCsvCell)
          .join(','),
      );
      for (const i of data.invoices) {
        lines.push(
          ['CUSTOMER_INVOICE', i.invoiceNumber, i.invoiceDate, i.projectNumber, i.customerName, i.status, i.grandTotal, i.taxAmount, i.customerGstin || '']
            .map(escapeCsvCell)
            .join(','),
        );
      }
      for (const c of data.creditNotes) {
        lines.push(
          ['CREDIT_NOTE', c.creditNoteNumber, c.creditDate, c.projectNumber, c.customerName, 'credit_note', c.totalAmount, c.taxAmount, c.invoiceNumber]
            .map(escapeCsvCell)
            .join(','),
        );
      }
      for (const r of data.receipts) {
        lines.push(
          ['RECEIPT', r.receiptNumber, r.receiptDate, r.projectNumber, r.customerName, `${r.paymentBucket}:${r.paymentMethod}`, r.amount, '0.00', r.referenceNumber || '']
            .map(escapeCsvCell)
            .join(','),
        );
      }
      for (const b of data.vendorBills) {
        lines.push(
          ['VENDOR_BILL', b.billEntryNumber, b.billDate, b.projectNumber || '', b.vendorName, b.matchStatus, b.grandTotal, b.taxAmount, `${b.poNumber} / ${b.vendorInvoiceNumber}`]
            .map(escapeCsvCell)
            .join(','),
        );
      }
      for (const p of data.vendorPayments) {
        lines.push(
          ['VENDOR_PAYMENT', p.paymentNumber, p.paymentDate, '', p.vendorName, p.paymentMethod, p.amount, '0.00', `${p.billEntryNumber} / ${p.referenceNumber || ''}`]
            .map(escapeCsvCell)
            .join(','),
        );
      }
      bytes = Buffer.from(lines.join('\r\n'), 'utf8');
    } else {
      ext = 'xml';
      const messages: string[] = [];
      for (const i of data.invoices) {
        messages.push(
          tallyVoucherXml({
            voucherType: 'Sales',
            date: i.invoiceDate,
            voucherNumber: i.invoiceNumber,
            partyLedger: i.customerLegalName || i.customerName,
            contraLedger: 'Project Sales Revenue',
            amount: i.grandTotal,
            narration: `Project ${i.projectNumber} invoice ${i.invoiceNumber}`,
          }),
        );
      }
      for (const c of data.creditNotes) {
        messages.push(
          tallyVoucherXml({
            voucherType: 'Credit Note',
            date: c.creditDate,
            voucherNumber: c.creditNoteNumber,
            partyLedger: c.customerName,
            contraLedger: 'Sales Credit Adjustments',
            amount: c.totalAmount,
            narration: `Credit note against ${c.invoiceNumber}: ${c.reason}`,
          }),
        );
      }
      for (const r of data.receipts) {
        messages.push(
          tallyVoucherXml({
            voucherType: 'Receipt',
            date: r.receiptDate,
            voucherNumber: r.receiptNumber,
            partyLedger: r.customerName,
            contraLedger: r.paymentBucket === 'cash' ? 'Cash-in-Hand' : `Bank Receipt (${r.paymentMethod})`,
            amount: r.amount,
            narration: `Project ${r.projectNumber} receipt [${r.paymentBucket}] ref ${r.referenceNumber || 'N/A'}`,
          }),
        );
      }
      for (const b of data.vendorBills) {
        messages.push(
          tallyVoucherXml({
            voucherType: 'Purchase',
            date: b.billDate,
            voucherNumber: b.billEntryNumber,
            partyLedger: b.vendorName,
            contraLedger: 'Project Material Purchases',
            amount: b.grandTotal,
            narration: `Vendor Inv ${b.vendorInvoiceNumber} against PO ${b.poNumber}`,
          }),
        );
      }
      for (const p of data.vendorPayments) {
        messages.push(
          tallyVoucherXml({
            voucherType: 'Payment',
            date: p.paymentDate,
            voucherNumber: p.paymentNumber,
            partyLedger: p.vendorName,
            contraLedger: p.paymentMethod === 'cash' ? 'Cash-in-Hand' : `Bank Payment (${p.paymentMethod})`,
            amount: p.amount,
            narration: `Payment for ${p.billEntryNumber} (${p.vendorInvoiceNumber})`,
          }),
        );
      }

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
      </REQUESTDESC>
      <REQUESTDATA>
${messages.join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
      bytes = Buffer.from(xml, 'utf8');
    }

    const { storageName, absolutePath } = await resolvePrivateDocumentPath({
      entityName: 'Tally_Exports',
      subfolder: 'finance',
      generatedFilename: `${randomUUID()}.${ext}`,
    });
    const checksumSha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(absolutePath, bytes);

    try {
      return await this.repo.withTransaction(async (tx) => {
        const exportNumber = await this.repo.allocateDocumentNumber(
          principal.companyId,
          'TALLY_EXPORT',
          'EXP-TALLY',
          5,
          tx,
        );

        const run = await this.repo.createExportRun(
          {
            exportNumber,
            companyId: principal.companyId,
            dateFrom: parsed.dateFrom,
            dateTo: parsed.dateTo,
            exportFormat: parsed.format,
            recordCountsJson: recordCounts,
            fileStorageName: storageName,
            fileChecksumSha256: checksumSha256,
            generatedByUserId: principal.userId,
          },
          tx,
        );

        await this.repo.appendAuditEvent(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'finance.tally_export_generated',
            targetType: 'accounting_export_run',
            targetId: run.id,
            requestId,
            metadata: {
              exportNumber,
              format: parsed.format,
              dateFrom: parsed.dateFrom,
              dateTo: parsed.dateTo,
              recordCounts,
              fileChecksumSha256: checksumSha256,
            },
          },
          tx,
        );

        return {
          ...run,
          fileStorageName: undefined,
        };
      });
    } catch (error) {
      await removePrivateFile(storageName).catch(() => undefined);
      throw error;
    }
  }

  async getExportDownloadFile(principal: AuthenticatedPrincipal, exportId: string) {
    assertFinancePermission(principal, 'finance.export.execute');
    const run = await this.repo.findExportRunById(principal.companyId, exportId);
    if (!run) throw new NotFoundError('Accounting export run not found.');

    const ext =
      run.exportFormat === 'xlsx' ? 'xlsx' : run.exportFormat === 'csv' ? 'csv' : 'xml';
    const mimeType =
      run.exportFormat === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : run.exportFormat === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/xml; charset=utf-8';

    return {
      filePath: resolvePrivateFile(run.fileStorageName),
      filename: `${run.exportNumber}.${ext}`,
      mimeType,
    };
  }
}
