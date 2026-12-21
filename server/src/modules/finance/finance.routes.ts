import { Router } from 'express';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { db } from '../../infrastructure/database/db.js';
import { computeFileSha256 } from '../../infrastructure/storage/fileSignature.js';
import {
  createPrivateUpload,
  removePrivateFile,
  sendPrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import {
  requireAuthentication,
  requireCsrf,
  requirePermission,
} from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import { FinanceRepository } from './finance.repository.js';
import { FinancePnlService } from './financePnl.service.js';
import { InvoiceService } from './invoice.service.js';
import { ReceiptService, type UploadedProof } from './receipt.service.js';
import { TallyExportService } from './tallyExport.service.js';
import { VendorBillService } from './vendorBill.service.js';

export const financeRepository = new FinanceRepository(db as any);
export const invoiceService = new InvoiceService(financeRepository);
export const receiptService = new ReceiptService(financeRepository);
export const vendorBillService = new VendorBillService(financeRepository);
export const financePnlService = new FinancePnlService(financeRepository);
export const tallyExportService = new TallyExportService(financeRepository);

const financeProofUpload = createPrivateUpload({
  policy: 'financeProof',
});

async function readUploadedProof(file?: Express.Multer.File): Promise<UploadedProof | undefined> {
  if (!file) return undefined;
  const checksumSha256 = await computeFileSha256(file.path);
  return {
    storageName: file.filename,
    checksumSha256,
    mimeType: file.mimetype,
    originalName: file.originalname,
  };
}

export function createFinanceRouter() {
  const router = Router();
  router.use(requireAuthentication);

  // --- Customer Invoices ---
  router.get('/invoices', requirePermission('finance.invoice.read'), async (req, res, next) => {
    try {
      const data = await invoiceService.listInvoices(getPrincipal(req), req.query);
      sendData(req, res, data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/invoices/:id', requirePermission('finance.invoice.read'), async (req, res, next) => {
    try {
      const invoice = await invoiceService.getInvoice(getPrincipal(req), req.params.id as string);
      sendData(req, res, { invoice });
    } catch (err) {
      next(err);
    }
  });

  router.get('/invoices/:id/pdf', requirePermission('finance.invoice.read'), async (req, res, next) => {
    try {
      const file = await invoiceService.getInvoicePdfFile(getPrincipal(req), req.params.id as string);
      await sendPrivateFile(req, res, {
        filePath: file.filePath,
        mimeType: file.mimeType,
        originalName: file.filename,
        inline: true,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/invoices', requireCsrf, requirePermission('finance.invoice.manage'), async (req, res, next) => {
    try {
      const created = await invoiceService.createInvoice(
        getPrincipal(req),
        req.body,
        getRequestId(req),
      );
      sendData(req, res, created, 201);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/invoices/from-milestone/:milestoneId',
    requireCsrf,
    requirePermission('finance.invoice.manage'),
    async (req, res, next) => {
      try {
        const created = await invoiceService.createInvoiceFromMilestone(
          getPrincipal(req),
          req.params.milestoneId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, created, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/projects/:projectId/payment-milestones/:id/invoice',
    requireCsrf,
    requirePermission('finance.invoice.manage'),
    async (req, res, next) => {
      try {
        const created = await invoiceService.createInvoiceFromPaymentMilestone(
          getPrincipal(req),
          req.params.projectId as string,
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, created, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/invoices/from-amc-schedule/:scheduleId',
    requireCsrf,
    requirePermission('finance.invoice.manage'),
    async (req, res, next) => {
      try {
        const created = await invoiceService.createInvoiceFromAmcSchedule(
          getPrincipal(req),
          req.params.scheduleId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, created, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/invoices/from-amc-spares/:contractId',
    requireCsrf,
    requirePermission('finance.invoice.manage'),
    async (req, res, next) => {
      try {
        const created = await invoiceService.createInvoiceFromAmcSpares(
          getPrincipal(req),
          req.params.contractId as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, created, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/invoices/:id/cancel',
    requireCsrf,
    requirePermission('finance.invoice.manage'),
    async (req, res, next) => {
      try {
        const invoice = await invoiceService.cancelInvoice(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { invoice });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/invoices/:id/approve-and-issue',
    requireCsrf,
    requirePermission('finance.invoice.approve'),
    async (req, res, next) => {
      try {
        const invoice = await invoiceService.approveAndIssueInvoice(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { invoice });
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Credit Notes ---
  router.get(
    '/projects/:projectId/credit-notes',
    requirePermission('finance.invoice.read'),
    async (req, res, next) => {
      try {
        await invoiceService.listInvoices(getPrincipal(req), {
          projectId: req.params.projectId as string,
          page: 1,
          pageSize: 1,
        });
        const items = await financeRepository.listCreditNotesForProject(
          getPrincipal(req).companyId,
          req.params.projectId as string,
        );
        sendData(req, res, {
          creditNotes: items.map((cn) => ({ ...cn })),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post('/credit-notes', requireCsrf, requirePermission('finance.invoice.manage'), async (req, res, next) => {
    try {
      const creditNote = await invoiceService.createCreditNote(
        getPrincipal(req),
        req.body,
        getRequestId(req),
      );
      sendData(req, res, { creditNote }, 201);
    } catch (err) {
      next(err);
    }
  });

  router.post('/credit-notes/:id/issue', requireCsrf, requirePermission('finance.invoice.approve'), async (req, res, next) => {
    try {
      const creditNote = await invoiceService.issueCreditNote(
        getPrincipal(req),
        req.params.id as string,
        req.body,
        getRequestId(req),
      );
      sendData(req, res, { creditNote });
    } catch (err) {
      next(err);
    }
  });

  router.get('/credit-notes/:id/pdf', requirePermission('finance.invoice.read'), async (req, res, next) => {
    try {
      const file = await invoiceService.getCreditNotePdfFile(
        getPrincipal(req),
        req.params.id as string,
      );
      await sendPrivateFile(req, res, {
        filePath: file.filePath,
        mimeType: file.mimeType,
        originalName: file.filename,
        inline: true,
      });
    } catch (err) {
      next(err);
    }
  });

  // --- Receipts (Cash / Non-Cash) ---
  router.get('/receipts', requirePermission('finance.receipt.read'), async (req, res, next) => {
    try {
      const data = await receiptService.listReceipts(getPrincipal(req), req.query);
      sendData(req, res, data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/receipts/:id', requirePermission('finance.receipt.read'), async (req, res, next) => {
    try {
      const receipt = await receiptService.getReceipt(getPrincipal(req), req.params.id as string);
      sendData(req, res, { receipt });
    } catch (err) {
      next(err);
    }
  });

  router.get('/receipts/:id/evidence', requirePermission('finance.receipt.read'), async (req, res, next) => {
    try {
      const file = await receiptService.getReceiptEvidenceFile(
        getPrincipal(req),
        req.params.id as string,
      );
      await sendPrivateFile(req, res, {
        filePath: file.filePath,
        mimeType: file.mimeType,
        originalName: file.filename,
        inline: true,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/receipts',
    requireCsrf,
    requirePermission('finance.receipt.manage'),
    financeProofUpload.single('evidence'),
    async (req, res, next) => {
      const uploaded = req.file;
      try {
        const proof = await readUploadedProof(uploaded);
        const receipt = await receiptService.createReceipt(
          getPrincipal(req),
          req.body,
          proof,
          getRequestId(req),
        );
        sendData(req, res, { receipt }, 201);
      } catch (err) {
        if (uploaded) await removePrivateFile(uploaded.filename).catch(() => undefined);
        next(err);
      }
    },
  );

  router.post('/receipts/:id/verify', requireCsrf, requirePermission('finance.receipt.verify'), async (req, res, next) => {
    try {
      const receipt = await receiptService.verifyReceipt(
        getPrincipal(req),
        req.params.id as string,
        req.body,
        getRequestId(req),
      );
      sendData(req, res, { receipt });
    } catch (err) {
      next(err);
    }
  });

  router.post('/receipts/:id/allocate', requireCsrf, requirePermission('finance.receipt.manage'), async (req, res, next) => {
    try {
      const result = await receiptService.allocateReceipt(
        getPrincipal(req),
        req.params.id as string,
        req.body,
        getRequestId(req),
      );
      sendData(req, res, result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/receipts/:id/reverse', requireCsrf, requirePermission('finance.receipt.verify'), async (req, res, next) => {
    try {
      const receipt = await receiptService.reverseReceipt(
        getPrincipal(req),
        req.params.id as string,
        req.body,
        getRequestId(req),
      );
      sendData(req, res, { receipt });
    } catch (err) {
      next(err);
    }
  });

  // --- Vendor Bills (3-Way Match) & Vendor Payments ---
  router.get('/vendor-bills', requirePermission('finance.vendor_bill.read'), async (req, res, next) => {
    try {
      const data = await vendorBillService.listVendorBills(getPrincipal(req), req.query);
      sendData(req, res, data);
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/vendor-bills/po-preview/:purchaseOrderId',
    requirePermission('finance.vendor_bill.read'),
    async (req, res, next) => {
      try {
        const preview = await vendorBillService.getPoMatchingPreview(
          getPrincipal(req),
          req.params.purchaseOrderId as string,
        );
        sendData(req, res, preview);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/vendor-bills/:id', requirePermission('finance.vendor_bill.read'), async (req, res, next) => {
    try {
      const bill = await vendorBillService.getVendorBill(
        getPrincipal(req),
        req.params.id as string,
      );
      sendData(req, res, { vendorBill: bill });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/vendor-bills/:id/attachment',
    requirePermission('finance.vendor_bill.read'),
    async (req, res, next) => {
      try {
        const file = await vendorBillService.getVendorBillAttachmentFile(
          getPrincipal(req),
          req.params.id as string,
        );
        await sendPrivateFile(req, res, {
          filePath: file.filePath,
          mimeType: file.mimeType,
          originalName: file.filename,
          inline: true,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/vendor-bills',
    requireCsrf,
    requirePermission('finance.vendor_bill.manage'),
    financeProofUpload.single('attachment'),
    async (req, res, next) => {
      const uploaded = req.file;
      try {
        const attachment = await readUploadedProof(uploaded);
        const rawBody = { ...req.body };
        if (typeof rawBody.lines === 'string') {
          rawBody.lines = JSON.parse(rawBody.lines);
        }
        const created = await vendorBillService.createVendorBill(
          getPrincipal(req),
          rawBody,
          attachment,
          getRequestId(req),
        );
        sendData(req, res, created, 201);
      } catch (err) {
        if (uploaded) await removePrivateFile(uploaded.filename).catch(() => undefined);
        next(err);
      }
    },
  );

  router.post(
    '/vendor-bills/:id/approve',
    requireCsrf,
    requirePermission('finance.vendor_bill.approve'),
    async (req, res, next) => {
      try {
        const vendorBill = await vendorBillService.approveVendorBill(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { vendorBill });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/vendor-payments',
    requireCsrf,
    requirePermission('finance.vendor_bill.manage'),
    async (req, res, next) => {
      try {
        const vendorPayment = await vendorBillService.recordVendorPayment(
          getPrincipal(req),
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { vendorPayment }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/vendor-payments/:id/verify',
    requireCsrf,
    requirePermission('finance.vendor_bill.approve'),
    async (req, res, next) => {
      try {
        const vendorPayment = await vendorBillService.verifyVendorPayment(
          getPrincipal(req),
          req.params.id as string,
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { vendorPayment });
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Project P&L ---
  router.get(
    '/projects/:projectId/pnl',
    requirePermission('finance.pnl.read'),
    async (req, res, next) => {
      try {
        const pnl = await financePnlService.getProjectPnl(
          getPrincipal(req),
          req.params.projectId as string,
        );
        sendData(req, res, { pnl });
      } catch (err) {
        next(err);
      }
    },
  );

  // --- Tally Exports ---
  router.get(
    '/exports/tally',
    requirePermission('finance.export.execute'),
    async (req, res, next) => {
      try {
        const data = await tallyExportService.listExportRuns(getPrincipal(req), req.query);
        sendData(req, res, data);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/exports/tally',
    requireCsrf,
    requirePermission('finance.export.execute'),
    async (req, res, next) => {
      try {
        const exportRun = await tallyExportService.generateExport(
          getPrincipal(req),
          req.body,
          getRequestId(req),
        );
        sendData(req, res, { exportRun }, 201);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/exports/tally/:id/download',
    requirePermission('finance.export.execute'),
    async (req, res, next) => {
      try {
        const file = await tallyExportService.getExportDownloadFile(
          getPrincipal(req),
          req.params.id as string,
        );
        await sendPrivateFile(req, res, {
          filePath: file.filePath,
          mimeType: file.mimeType,
          originalName: file.filename,
          inline: false,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
