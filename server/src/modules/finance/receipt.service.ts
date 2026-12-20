import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { AppError, ConflictError, NotFoundError } from '../../core/errors/appError.js';
import { relocateUploadedFileIfPresent } from '../../infrastructure/storage/folderResolver.js';
import { removePrivateFile, resolvePrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { assertProjectWritable } from '../projects/projectWriteLock.js';
import { FinanceRepository } from './finance.repository.js';
import {
  allocateReceiptSchema,
  createReceiptSchema,
  listReceiptsQuerySchema,
  reverseReceiptSchema,
  versionGuardSchema,
} from './finance.schemas.js';
import {
  assertFinancePermission,
  assertFinanceProjectScope,
  assertNonSelfApproval,
  resolveAllowedProjectIds,
} from './financeScope.js';

export type UploadedProof = {
  storageName: string;
  checksumSha256: string;
  mimeType: string;
  originalName: string;
};

export class ReceiptService {
  constructor(private readonly repo: FinanceRepository) {}

  async listReceipts(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    assertFinancePermission(principal, 'finance.receipt.read');
    const query = listReceiptsQuerySchema.parse(rawQuery);
    if (query.projectId) {
      await assertFinanceProjectScope(this.repo, principal, query.projectId);
    }
    const allowedProjectIds = await resolveAllowedProjectIds(this.repo, principal);
    const res = await this.repo.listReceipts(principal.companyId, {
      projectId: query.projectId,
      paymentBucket: query.paymentBucket,
      status: query.status,
      search: query.search,
      allowedProjectIds,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
      sort: query.sort,
      direction: query.direction,
    });
    return {
      items: res.items,
      total: res.total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getReceipt(principal: AuthenticatedPrincipal, receiptId: string) {
    assertFinancePermission(principal, 'finance.receipt.read');
    const receipt = await this.repo.findReceiptById(principal.companyId, receiptId);
    if (!receipt) throw new NotFoundError('Receipt not found.');
    await assertFinanceProjectScope(this.repo, principal, receipt.projectId);
    const allocations = await this.repo.listReceiptAllocationsForReceipt(
      principal.companyId,
      receiptId,
    );
    return {
      ...receipt,
      evidenceStorageName: undefined,
      hasEvidence: Boolean(receipt.evidenceStorageName),
      allocations,
    };
  }

  async createReceipt(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    proof?: UploadedProof,
    requestId = 'rcp-create',
  ) {
    assertFinancePermission(principal, 'finance.receipt.manage');
    const parsed = createReceiptSchema.parse(payload);
    await assertFinanceProjectScope(this.repo, principal, parsed.projectId);

    const projectCtx = await this.repo.findCompanyAndProjectContext(
      principal.companyId,
      parsed.projectId,
    );
    if (!projectCtx) throw new NotFoundError('Project not found.');
    if ((projectCtx as { projectStatus?: string }).projectStatus) {
      assertProjectWritable(
        (projectCtx as { projectStatus: string }).projectStatus,
        'receipt_record',
      );
    }

    const amount = new Decimal(parsed.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const paymentBucket = parsed.paymentMethod === 'cash' ? 'cash' : 'non_cash';
    const proofStorageName = proof?.storageName
      ? await relocateUploadedFileIfPresent(proof.storageName, {
          entityName: projectCtx.projectTitle || projectCtx.customerDisplayName || 'Finance',
          subfolder: 'finance',
        })
      : null;

    try {
      return await this.repo.withTransaction(async (tx) => {
      const receiptNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'CUSTOMER_RECEIPT',
        'FS-RCP',
        6,
        tx,
      );

      const created = await this.repo.createReceipt(
        {
          receiptNumber,
          companyId: principal.companyId,
          projectId: parsed.projectId,
          customerId: projectCtx.customerId,
          paymentMethod: parsed.paymentMethod,
          paymentBucket,
          receiptDate: parsed.receiptDate,
          amount: amount.toFixed(2),
          allocatedAmount: '0.00',
          unallocatedAmount: amount.toFixed(2),
          referenceNumber: parsed.referenceNumber ?? null,
          evidenceStorageName: proofStorageName,
          evidenceChecksumSha256: proof?.checksumSha256 ?? null,
          evidenceMimeType: proof?.mimeType ?? null,
          evidenceOriginalName: proof?.originalName ?? null,
          status: 'recorded',
          recordedByUserId: principal.userId,
          notes: parsed.notes ?? null,
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.receipt_recorded',
          targetType: 'receipt',
          targetId: created.id,
          requestId,
          metadata: {
            receiptNumber,
            paymentMethod: parsed.paymentMethod,
            paymentBucket,
            amount: created.amount,
          },
        },
        tx,
      );

      return {
        ...created,
        evidenceStorageName: undefined,
        hasEvidence: Boolean(created.evidenceStorageName),
      };
      });
    } catch (error) {
      if (proofStorageName) await removePrivateFile(proofStorageName).catch(() => {});
      throw error;
    }
  }

  async verifyReceipt(
    principal: AuthenticatedPrincipal,
    receiptId: string,
    payload: unknown = {},
    requestId = 'rcp-verify',
  ) {
    assertFinancePermission(principal, 'finance.receipt.verify');
    const parsed = versionGuardSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const locked = await this.repo.findReceiptById(principal.companyId, receiptId, tx, true);
      if (!locked) throw new NotFoundError('Receipt not found.');
      await assertFinanceProjectScope(this.repo, principal, locked.projectId, tx);

      if (locked.status !== 'recorded') {
        throw new ConflictError(`Receipt ${locked.receiptNumber} cannot be verified from status ${locked.status}.`);
      }
      if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== locked.rowVersion) {
        throw new ConflictError('Receipt has been modified. Reload and retry.');
      }

      const { administratorOverride } = assertNonSelfApproval(
        principal,
        locked.recordedByUserId,
        'verify',
      );

      let countersignId: string | null = null;
      if (administratorOverride) {
        const dualApproval = await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'receipt',
          entityId: receiptId,
          action: 'finance.receipt_verified',
          amount: locked.amount,
          currency: 'INR',
          payload: {
            receiptId,
            rowVersion: locked.rowVersion,
            amount: locked.amount,
          },
          requestId,
        });
        countersignId = dualApproval.countersignId;
      }

      const updated = await this.repo.updateReceipt(
        principal.companyId,
        receiptId,
        {
          status: 'verified',
          verifiedByUserId: principal.userId,
          verifiedAt: new Date(),
        },
        locked.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent receipt modification detected.');

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.receipt_verified',
          targetType: 'receipt',
          targetId: receiptId,
          requestId,
          metadata: {
            receiptNumber: locked.receiptNumber,
            paymentBucket: locked.paymentBucket,
            amount: locked.amount,
            administratorOverride,
            countersignId,
          },
        },
        tx,
      );

      return {
        ...updated,
        evidenceStorageName: undefined,
        hasEvidence: Boolean(updated.evidenceStorageName),
      };
    });
  }

  async allocateReceipt(
    principal: AuthenticatedPrincipal,
    receiptId: string,
    payload: unknown,
    requestId = 'rcp-allocate',
  ) {
    assertFinancePermission(principal, 'finance.receipt.manage');
    const parsed = allocateReceiptSchema.parse(payload);

    const uniqueInvoiceIds = new Set(parsed.allocations.map((a) => a.invoiceId));
    if (uniqueInvoiceIds.size !== parsed.allocations.length) {
      throw new AppError(
        'DUPLICATE_INVOICE_IN_ALLOCATION',
        'Each invoice may appear only once in a single receipt allocation request.',
        422,
      );
    }

    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          receiptId,
          allocations: [...parsed.allocations].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId)),
        }),
      )
      .digest('hex');

    return this.repo.withTransaction(async (tx) => {
      if (parsed.idempotencyKey) {
        const existingIdem = await this.repo.findIdempotency(
          principal.companyId,
          principal.userId,
          'finance.receipt.allocate',
          parsed.idempotencyKey,
          tx,
        );
        if (existingIdem) {
          if (existingIdem.payloadHash !== payloadHash) {
            throw new ConflictError('Idempotency key reused with different allocation payload.');
          }
          if (existingIdem.responseBody) {
            return existingIdem.responseBody;
          }
        }
      }

      const lockedReceipt = await this.repo.findReceiptById(principal.companyId, receiptId, tx, true);
      if (!lockedReceipt) throw new NotFoundError('Receipt not found.');
      await assertFinanceProjectScope(this.repo, principal, lockedReceipt.projectId, tx);

      if (lockedReceipt.status !== 'verified') {
        throw new ConflictError('Receipt must be independently verified before allocating to invoices.');
      }
      if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== lockedReceipt.rowVersion) {
        throw new ConflictError('Receipt has been modified. Reload and retry.');
      }

      const totalRequested = parsed.allocations.reduce(
        (sum, item) => sum.plus(new Decimal(item.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)),
        new Decimal(0),
      );
      const unallocated = new Decimal(lockedReceipt.unallocatedAmount);
      if (totalRequested.gt(unallocated)) {
        throw new AppError(
          'ALLOCATION_EXCEEDS_RECEIPT',
          `Requested allocation (${totalRequested.toFixed(2)}) exceeds receipt unallocated balance (${unallocated.toFixed(2)}).`,
          422,
        );
      }

      const sortedAllocations = [...parsed.allocations].sort((a, b) =>
        a.invoiceId.localeCompare(b.invoiceId),
      );

      const createdAllocations = [];
      for (const item of sortedAllocations) {
        const lockedInv = await this.repo.findInvoiceById(
          principal.companyId,
          item.invoiceId,
          tx,
          true,
        );
        if (!lockedInv) {
          throw new NotFoundError(`Invoice ${item.invoiceId} not found.`);
        }
        if (lockedInv.projectId !== lockedReceipt.projectId) {
          throw new AppError(
            'CROSS_PROJECT_ALLOCATION',
            `Invoice ${lockedInv.invoiceNumber} does not belong to receipt project.`,
            422,
          );
        }
        if (lockedInv.status !== 'issued' && lockedInv.status !== 'partially_paid') {
          throw new ConflictError(
            `Invoice ${lockedInv.invoiceNumber} is ${lockedInv.status} and cannot receive allocations.`,
          );
        }

        const allocAmt = new Decimal(item.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const invBalance = new Decimal(lockedInv.balanceDue);
        if (allocAmt.gt(invBalance)) {
          throw new AppError(
            'ALLOCATION_EXCEEDS_INVOICE_BALANCE',
            `Allocation (${allocAmt.toFixed(2)}) exceeds balance due (${invBalance.toFixed(2)}) on invoice ${lockedInv.invoiceNumber}.`,
            422,
          );
        }

        let allocationRow;
        try {
          allocationRow = await this.repo.createReceiptAllocation(
            {
              companyId: principal.companyId,
              receiptId,
              invoiceId: lockedInv.id,
              allocatedAmount: allocAmt.toFixed(2),
              allocatedByUserId: principal.userId,
            },
            tx,
          );
        } catch (err: any) {
          if (err?.code === '23505') {
            throw new ConflictError(
              `Receipt ${lockedReceipt.receiptNumber} already has an allocation against invoice ${lockedInv.invoiceNumber}.`,
            );
          }
          throw err;
        }
        createdAllocations.push(allocationRow);

        const nextAmountPaid = new Decimal(lockedInv.amountPaid)
          .plus(allocAmt)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const nextBalanceDue = invBalance
          .minus(allocAmt)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const nextStatus = nextBalanceDue.eq(0) ? 'paid' : 'partially_paid';

        await this.repo.updateInvoice(
          principal.companyId,
          lockedInv.id,
          {
            amountPaid: nextAmountPaid.toFixed(2),
            balanceDue: nextBalanceDue.toFixed(2),
            status: nextStatus,
          },
          lockedInv.rowVersion,
          tx,
        );
      }

      const nextAllocated = new Decimal(lockedReceipt.allocatedAmount)
        .plus(totalRequested)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const nextUnallocated = unallocated
        .minus(totalRequested)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const updatedReceipt = await this.repo.updateReceipt(
        principal.companyId,
        receiptId,
        {
          allocatedAmount: nextAllocated.toFixed(2),
          unallocatedAmount: nextUnallocated.toFixed(2),
        },
        lockedReceipt.rowVersion,
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.receipt_allocated',
          targetType: 'receipt',
          targetId: receiptId,
          requestId,
          metadata: {
            receiptNumber: lockedReceipt.receiptNumber,
            totalAllocatedNow: totalRequested.toFixed(2),
            remainingUnallocated: nextUnallocated.toFixed(2),
            invoiceIds: sortedAllocations.map((a) => a.invoiceId),
          },
        },
        tx,
      );

      const resultBody = {
        receipt: {
          ...updatedReceipt!,
          evidenceStorageName: undefined,
          hasEvidence: Boolean(updatedReceipt!.evidenceStorageName),
        },
        allocations: createdAllocations,
      };

      if (parsed.idempotencyKey) {
        await this.repo.saveIdempotency(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'finance.receipt.allocate',
            idempotencyKey: parsed.idempotencyKey,
            payloadHash,
            responseStatus: 200,
            responseBody: resultBody as unknown as Record<string, unknown>,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
          tx,
        );
      }

      return resultBody;
    });
  }

  async reverseReceipt(
    principal: AuthenticatedPrincipal,
    receiptId: string,
    payload: unknown,
    requestId = 'rcp-reverse',
  ) {
    assertFinancePermission(principal, 'finance.receipt.verify');
    const parsed = reverseReceiptSchema.parse(payload);

    return this.repo.withTransaction(async (tx) => {
      const lockedReceipt = await this.repo.findReceiptById(principal.companyId, receiptId, tx, true);
      if (!lockedReceipt) throw new NotFoundError('Receipt not found.');
      await assertFinanceProjectScope(this.repo, principal, lockedReceipt.projectId, tx);

      if (lockedReceipt.status === 'reversed') {
        throw new ConflictError('Receipt is already reversed.');
      }
      if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== lockedReceipt.rowVersion) {
        throw new ConflictError('Receipt has been modified. Reload and retry.');
      }

      const { administratorOverride } = assertNonSelfApproval(
        principal,
        lockedReceipt.recordedByUserId,
        'reverse',
      );

      let countersignId: string | null = null;
      if (administratorOverride) {
        const dualApproval = await assertAdminDualApprovalInTx(tx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'receipt',
          entityId: receiptId,
          action: 'finance.receipt_reversed',
          amount: lockedReceipt.amount,
          currency: 'INR',
          payload: {
            receiptId,
            rowVersion: lockedReceipt.rowVersion,
            reversalReason: parsed.reversalReason,
            amount: lockedReceipt.amount,
          },
          reason: parsed.reversalReason,
          requestId,
        });
        countersignId = dualApproval.countersignId;
      }

      const deletedAllocs = await this.repo.deleteReceiptAllocations(
        principal.companyId,
        receiptId,
        tx,
      );

      const sortedAllocs = [...deletedAllocs].sort((a, b) =>
        a.invoiceId.localeCompare(b.invoiceId),
      );
      for (const alloc of sortedAllocs) {
        const lockedInv = await this.repo.findInvoiceById(
          principal.companyId,
          alloc.invoiceId,
          tx,
          true,
        );
        if (!lockedInv) continue;

        const allocAmt = new Decimal(alloc.allocatedAmount);
        const nextPaid = Decimal.max(0, new Decimal(lockedInv.amountPaid).minus(allocAmt)).toDecimalPlaces(
          2,
          Decimal.ROUND_HALF_UP,
        );
        const nextBalance = new Decimal(lockedInv.balanceDue)
          .plus(allocAmt)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const nextStatus = nextPaid.gt(0) ? 'partially_paid' : 'issued';

        await this.repo.updateInvoice(
          principal.companyId,
          lockedInv.id,
          {
            amountPaid: nextPaid.toFixed(2),
            balanceDue: nextBalance.toFixed(2),
            status: nextStatus,
          },
          lockedInv.rowVersion,
          tx,
        );
      }

      const reversed = await this.repo.updateReceipt(
        principal.companyId,
        receiptId,
        {
          status: 'reversed',
          allocatedAmount: '0.00',
          unallocatedAmount: lockedReceipt.amount,
          reversalReason: parsed.reversalReason,
          reversedAt: new Date(),
        },
        lockedReceipt.rowVersion,
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.receipt_reversed',
          targetType: 'receipt',
          targetId: receiptId,
          requestId,
          metadata: {
            receiptNumber: lockedReceipt.receiptNumber,
            reversalReason: parsed.reversalReason,
            reversedAllocationsCount: sortedAllocs.length,
            administratorOverride,
            countersignId,
          },
        },
        tx,
      );

      return {
        ...reversed!,
        evidenceStorageName: undefined,
        hasEvidence: Boolean(reversed!.evidenceStorageName),
      };
    });
  }

  async getReceiptEvidenceFile(principal: AuthenticatedPrincipal, receiptId: string) {
    assertFinancePermission(principal, 'finance.receipt.read');
    const receipt = await this.repo.findReceiptById(principal.companyId, receiptId);
    if (!receipt) throw new NotFoundError('Receipt not found.');
    await assertFinanceProjectScope(this.repo, principal, receipt.projectId);
    if (!receipt.evidenceStorageName) {
      throw new NotFoundError('No receipt evidence uploaded.');
    }
    return {
      filePath: resolvePrivateFile(receipt.evidenceStorageName),
      filename: receipt.evidenceOriginalName || `${receipt.receiptNumber}-evidence`,
      mimeType: receipt.evidenceMimeType || 'application/octet-stream',
    };
  }
}
