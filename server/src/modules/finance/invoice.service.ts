import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { Decimal } from 'decimal.js';
import { AppError, ConflictError, NotFoundError } from '../../core/errors/appError.js';
import { getPdfTemplates } from '../../infrastructure/documents/templates/registry.js';
import {
  formatCompanyPrefixedCode,
  resolveCompanyDocumentPrefix,
} from '../../infrastructure/documents/documentNumberPrefix.js';
import { resolvePrivateDocumentPath } from '../../infrastructure/storage/folderResolver.js';
import {
  removePrivateFile,
  resolvePrivateFile,
} from '../../infrastructure/storage/localFileStorage.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { executeWithIdempotency, hashIdempotencyPayload } from '../platform/idempotency.js';
import { assertProjectWritable } from '../projects/projectWriteLock.js';
import { FinanceRepository, type TxOrDb } from './finance.repository.js';
import {
  cancelInvoiceSchema,
  createCreditNoteSchema,
  createInvoiceFromAmcScheduleSchema,
  createInvoiceFromAmcSparesSchema,
  createInvoiceFromMilestoneSchema,
  createInvoiceSchema,
  listInvoicesQuerySchema,
  versionGuardSchema,
} from './finance.schemas.js';
import {
  assertFinancePermission,
  assertFinanceProjectScope,
  assertNonSelfApproval,
  resolveAllowedProjectIds,
} from './financeScope.js';

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(dateStr: string, days: number) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export class InvoiceService {
  constructor(private readonly repo: FinanceRepository) {}

  async listInvoices(principal: AuthenticatedPrincipal, rawQuery: unknown) {
    assertFinancePermission(principal, 'finance.invoice.read');
    const query = listInvoicesQuerySchema.parse(rawQuery);
    if (query.projectId) {
      await assertFinanceProjectScope(this.repo, principal, query.projectId);
    }
    const allowedProjectIds = await resolveAllowedProjectIds(this.repo, principal);
    const res = await this.repo.listInvoices(principal.companyId, {
      projectId: query.projectId,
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

  async getInvoice(principal: AuthenticatedPrincipal, invoiceId: string) {
    assertFinancePermission(principal, 'finance.invoice.read');
    const detail = await this.repo.findInvoiceDetail(principal.companyId, invoiceId);
    if (!detail) throw new NotFoundError('Invoice not found.');
    await assertFinanceProjectScope(this.repo, principal, detail.invoice.projectId);
    return {
      ...detail.invoice,
      projectNumber: detail.projectNumber,
      projectTitle: detail.projectTitle,
      customerDisplayName: detail.customerDisplayName,
      customerLegalName: detail.customerLegalName,
      customerGstin: detail.customerGstin,
      createdByName: detail.createdByName,
      milestoneNumber: detail.milestoneNumber,
      milestoneName: detail.milestoneName,
      pdfStorageName: undefined,
      hasPdf: Boolean(detail.invoice.pdfStorageName),
      lines: detail.lines,
      creditNotes: detail.creditNotes.map((cn) => ({
        ...cn,
        pdfStorageName: undefined,
        hasPdf: Boolean(cn.pdfStorageName),
      })),
      allocations: detail.allocations,
    };
  }

  async createInvoice(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'inv-create',
    externalTx?: TxOrDb,
    extraLinks?: { paymentScheduleRowId?: string | null },
  ) {
    assertFinancePermission(principal, 'finance.invoice.manage');
    const parsed = createInvoiceSchema.parse(payload);
    await assertFinanceProjectScope(this.repo, principal, parsed.projectId);

    if (parsed.dueDate < parsed.invoiceDate) {
      throw new AppError('VALIDATION_ERROR', 'Due date cannot precede invoice date.', 422);
    }

    const projectCtx = await this.repo.findCompanyAndProjectContext(
      principal.companyId,
      parsed.projectId,
    );
    if (!projectCtx) throw new NotFoundError('Project not found.');
    if ((projectCtx as { projectStatus?: string }).projectStatus) {
      assertProjectWritable(
        (projectCtx as { projectStatus: string }).projectStatus,
        parsed.milestoneId ? 'invoice_preapproved_milestone' : 'invoice_create',
      );
    }

    if (parsed.milestoneId) {
      if ((projectCtx as { billingMode?: string }).billingMode === 'payment_schedule') {
        throw new AppError(
          'USE_PAYMENT_SCHEDULE',
          'This project uses a Payment Schedule; generate invoices from a Payment Milestone instead of execution milestones.',
          409,
        );
      }
      const milestone = await this.repo.findMilestoneForBilling(
        principal.companyId,
        parsed.milestoneId,
      );
      if (!milestone || milestone.projectId !== parsed.projectId) {
        throw new NotFoundError('Milestone not found for this project.');
      }
      if (milestone.billingStatus === 'invoiced') {
        throw new ConflictError('This milestone has already been invoiced.');
      }
    }

    const computedLines = parsed.lines.map((line, index) => {
      const qty = new Decimal(line.quantity);
      const rate = new Decimal(line.unitRate);
      const taxPct = new Decimal(line.taxPercent);
      const base = qty.mul(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const lineTax = base.mul(taxPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const total = base.plus(lineTax).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      return {
        companyId: principal.companyId,
        lineNumber: index + 1,
        description: line.description,
        hsnSacCode: line.hsnSacCode ?? null,
        quantity: qty.toFixed(4),
        unitSymbol: line.unitSymbol,
        unitRate: rate.toFixed(2),
        taxPercent: taxPct.toFixed(2),
        taxAmount: lineTax.toFixed(2),
        lineTotal: total.toFixed(2),
        _base: base,
        _tax: lineTax,
      };
    });

    const subtotal = computedLines.reduce((acc, l) => acc.plus(l._base), new Decimal(0));
    const lineTaxTotal = computedLines.reduce((acc, l) => acc.plus(l._tax), new Decimal(0));
    const discount = new Decimal(parsed.discountAmount);
    const retention = new Decimal(parsed.retentionAmount);
    const rounding = new Decimal(parsed.roundingAdjustment);

    if (discount.gt(subtotal)) {
      throw new AppError('VALIDATION_ERROR', 'Discount cannot exceed subtotal.', 422);
    }

    const grandTotal = subtotal
      .minus(discount)
      .plus(lineTaxTotal)
      .plus(rounding)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    if (grandTotal.lt(0)) {
      throw new AppError('VALIDATION_ERROR', 'Invoice grand total cannot be negative.', 422);
    }
    if (retention.gt(grandTotal)) {
      throw new AppError('VALIDATION_ERROR', 'Retention amount cannot exceed invoice total.', 422);
    }

    const taxBreakdownJson =
      parsed.taxBreakdownJson && parsed.taxBreakdownJson.length > 0
        ? parsed.taxBreakdownJson.map((t) => ({
            label: t.label,
            ratePercent: new Decimal(t.ratePercent).toFixed(2),
            taxableAmount: new Decimal(t.taxableAmount).toFixed(2),
            taxAmount: new Decimal(t.taxAmount).toFixed(2),
          }))
        : lineTaxTotal.gt(0)
          ? [
              {
                label: 'Explicit Line Tax',
                ratePercent: '0.00',
                taxableAmount: subtotal.minus(discount).toFixed(2),
                taxAmount: lineTaxTotal.toFixed(2),
              },
            ]
          : [];

    const runInTx = async (tx: TxOrDb) => {
      const invoiceNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'CUSTOMER_INVOICE',
        'FS-INV',
        6,
        tx,
      );

      const created = await this.repo.createInvoice(
        {
          companyId: principal.companyId,
          invoiceNumber,
          projectId: parsed.projectId,
          customerId: projectCtx.customerId,
          quotationRevisionId: projectCtx.quotationRevisionId ?? null,
          milestoneId: parsed.milestoneId ?? null,
          paymentScheduleRowId: extraLinks?.paymentScheduleRowId ?? null,
          status: 'draft',
          invoiceDate: parsed.invoiceDate,
          dueDate: parsed.dueDate,
          currency: parsed.currency,
          subtotal: subtotal.toFixed(2),
          discountAmount: discount.toFixed(2),
          taxAmount: lineTaxTotal.toFixed(2),
          retentionAmount: retention.toFixed(2),
          roundingAdjustment: rounding.toFixed(2),
          grandTotal: grandTotal.toFixed(2),
          creditNoteTotal: '0.00',
          amountPaid: '0.00',
          balanceDue: grandTotal.toFixed(2),
          taxBreakdownJson,
          notes: parsed.notes ?? null,
          createdByUserId: principal.userId,
        },
        computedLines.map(({ _base: _b, _tax: _t, ...line }) => line),
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.invoice_created',
          targetType: 'invoice',
          targetId: created.invoice.id,
          requestId,
          metadata: {
            invoiceNumber,
            projectId: parsed.projectId,
            milestoneId: parsed.milestoneId ?? null,
            grandTotal: created.invoice.grandTotal,
          },
        },
        tx,
      );

      return created;
    };

    return externalTx ? runInTx(externalTx) : this.repo.withTransaction(runInTx);
  }

  async createInvoiceFromMilestone(
    principal: AuthenticatedPrincipal,
    milestoneId: string,
    payload: unknown,
    requestId = 'inv-milestone',
  ) {
    assertFinancePermission(principal, 'finance.invoice.manage');
    const parsed = createInvoiceFromMilestoneSchema.parse(payload ?? {});

    const milestone = await this.repo.findMilestoneForBilling(principal.companyId, milestoneId);
    if (!milestone) throw new NotFoundError('Milestone not found.');
    await assertFinanceProjectScope(this.repo, principal, milestone.projectId);

    if (milestone.status !== 'completed') {
      throw new AppError(
        'MILESTONE_NOT_COMPLETED',
        'Milestone must be completed before generating an invoice.',
        409,
      );
    }
    if (milestone.billingStatus === 'invoiced') {
      throw new ConflictError('An invoice has already been issued for this milestone.');
    }

    const projectCtx = await this.repo.findCompanyAndProjectContext(
      principal.companyId,
      milestone.projectId,
    );
    if (!projectCtx) throw new NotFoundError('Project context not found.');
    if ((projectCtx as { billingMode?: string }).billingMode === 'payment_schedule') {
      throw new AppError(
        'USE_PAYMENT_SCHEDULE',
        'This project uses a Payment Schedule; generate invoices from a Payment Milestone instead of execution milestones.',
        409,
      );
    }

    const billingPct = new Decimal(milestone.billingPercentage);
    let variationAmount: string | null = null;
    if (billingPct.lte(0)) {
      if (milestone.milestoneNumber.startsWith('MS-VAR-')) {
        variationAmount =
          typeof this.repo.findApprovedVariationAmountForMilestone === 'function'
            ? await this.repo.findApprovedVariationAmountForMilestone(
                principal.companyId,
                milestone.projectId,
                milestone.milestoneNumber,
              )
            : null;
        if (!variationAmount && milestone.description) {
          const m = milestone.description.match(/\[VARIATION_AMOUNT:(-?\d+(?:\.\d{1,2})?)\]/);
          if (m?.[1]) variationAmount = m[1];
        }
      }
      if (!variationAmount || new Decimal(variationAmount).lte(0)) {
        throw new AppError(
          'ZERO_BILLING_PERCENTAGE',
          'Milestone has 0% billing percentage.',
          422,
        );
      }
    }

    if ((projectCtx as { projectStatus?: string }).projectStatus) {
      assertProjectWritable(
        (projectCtx as { projectStatus: string }).projectStatus,
        'invoice_preapproved_milestone',
      );
    }

    const originalContractBase = new Decimal(
      projectCtx.originalContractValue ??
        projectCtx.quotationGrandTotal ??
        projectCtx.revisedContractValue ??
        '0',
    );
    const revisedContractCeiling = new Decimal(
      projectCtx.revisedContractValue ??
        projectCtx.originalContractValue ??
        projectCtx.quotationGrandTotal ??
        '0',
    );
    if (originalContractBase.lte(0) && !variationAmount) {
      throw new AppError(
        'CONTRACT_VALUE_MISSING',
        'Project does not have an accepted quotation or contract baseline value.',
        422,
      );
    }

    const grossMilestoneAmount = variationAmount
      ? new Decimal(variationAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : originalContractBase.mul(billingPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const invDate = parsed.invoiceDate ?? todayIso();
    const dueDate = parsed.dueDate ?? addDaysIso(invDate, 15);
    const taxPct = new Decimal(parsed.taxPercent);
    if (taxPct.gt(0) && !parsed.taxLabel?.trim()) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Explicit tax label (e.g. IGST / CGST+SGST) is required when tax percentage is above zero.',
        422,
      );
    }

    const discount = new Decimal(parsed.discountAmount);
    const taxable = Decimal.max(0, grossMilestoneAmount.minus(discount));
    const taxAmt = taxable.mul(taxPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    if (
      revisedContractCeiling.gt(0) &&
      typeof this.repo.sumNonCancelledProjectInvoices === 'function'
    ) {
      const invoicedSummary = await this.repo.sumNonCancelledProjectInvoices(
        principal.companyId,
        milestone.projectId,
      );
      const projectedTotalBilled = new Decimal(invoicedSummary.netTotal).plus(taxable);
      if (projectedTotalBilled.gt(revisedContractCeiling)) {
        throw new AppError(
          'INVOICE_EXCEEDS_CONTRACT_VALUE',
          `Generating this milestone invoice (${projectedTotalBilled.toFixed(2)}) exceeds the revised contract ceiling (${revisedContractCeiling.toFixed(2)}).`,
          422,
        );
      }
    }

    const idemPayloadHash = hashIdempotencyPayload({
      milestoneId,
      invoiceDate: invDate,
      dueDate,
      taxPercent: taxPct.toFixed(2),
      discountAmount: discount.toFixed(2),
      retentionAmount: parsed.retentionAmount,
      roundingAdjustment: parsed.roundingAdjustment,
    });

    const createPayload = {
      projectId: milestone.projectId,
      milestoneId: milestone.id,
      invoiceDate: invDate,
      dueDate,
      currency: 'INR',
      discountAmount: discount.toFixed(2),
      retentionAmount: parsed.retentionAmount,
      roundingAdjustment: parsed.roundingAdjustment,
      taxBreakdownJson: taxAmt.gt(0)
        ? [
            {
              label: parsed.taxLabel!.trim(),
              ratePercent: taxPct.toFixed(2),
              taxableAmount: taxable.toFixed(2),
              taxAmount: taxAmt.toFixed(2),
            },
          ]
        : [],
      notes:
        parsed.notes ??
        (variationAmount
          ? `Variation milestone billing (${milestone.milestoneNumber}: ${milestone.name}).`
          : `Milestone billing (${milestone.milestoneNumber}: ${milestone.name} at ${billingPct.toFixed(2)}% of original contract value).`),
      lines: [
        {
          description: variationAmount
            ? `${milestone.milestoneNumber} — ${milestone.name} (Variation Milestone)`
            : `${milestone.milestoneNumber} — ${milestone.name} (${billingPct.toFixed(2)}% milestone billing)`,
          hsnSacCode: parsed.hsnSacCode ?? null,
          quantity: '1.0000',
          unitSymbol: 'LS',
          unitRate: grossMilestoneAmount.toFixed(2),
          taxPercent: taxPct.toFixed(2),
        },
      ],
    };

    return this.repo.withTransaction(async (tx) => {
      if (tx && typeof tx === 'object' && 'insert' in tx) {
        const result = await executeWithIdempotency({
          tx: tx as never,
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.invoice.from_milestone',
          idempotencyKey: parsed.idempotencyKey,
          payloadHash: idemPayloadHash,
          statusCode: 201,
          run: async () => (await this.createInvoice(principal, createPayload, requestId, tx)) as unknown as Record<string, unknown>,
        });
        return result.body as unknown as Awaited<ReturnType<InvoiceService['createInvoice']>>;
      }

      const existingIdem = await this.repo.findIdempotency(
        principal.companyId,
        principal.userId,
        'finance.invoice.from_milestone',
        parsed.idempotencyKey,
        tx,
      );
      if (existingIdem) {
        if (existingIdem.payloadHash !== idemPayloadHash) {
          throw new AppError(
            'IDEMPOTENCY_CONFLICT',
            'This idempotencyKey was already used with different milestone invoice details.',
            409,
          );
        }
        if (existingIdem.responseBody && typeof existingIdem.responseBody === 'object' && 'invoice' in existingIdem.responseBody) {
          return existingIdem.responseBody as unknown as Awaited<ReturnType<InvoiceService['createInvoice']>>;
        }
      }

      const created = await this.createInvoice(principal, createPayload, requestId, tx);

      await this.repo.saveIdempotency(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.invoice.from_milestone',
          idempotencyKey: parsed.idempotencyKey,
          payloadHash: idemPayloadHash,
          responseStatus: 201,
          responseBody: created as unknown as Record<string, unknown>,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
        tx,
      );
      return created;
    });
  }

  async createInvoiceFromPaymentMilestone(
    principal: AuthenticatedPrincipal,
    projectId: string,
    paymentMilestoneId: string,
    payload: unknown,
    requestId = 'inv-payment-milestone',
  ) {
    assertFinancePermission(principal, 'finance.invoice.manage');
    const parsed = createInvoiceFromMilestoneSchema.parse(payload ?? {});
    await assertFinanceProjectScope(this.repo, principal, projectId);

    const projectCtx = await this.repo.findCompanyAndProjectContext(principal.companyId, projectId);
    if (!projectCtx) throw new NotFoundError('Project context not found.');
    if ((projectCtx as { billingMode?: string }).billingMode !== 'payment_schedule') {
      throw new AppError(
        'PAYMENT_SCHEDULE_DISABLED',
        'This project uses Legacy Execution Milestone billing; payment milestones are not active.',
        409,
      );
    }
    if ((projectCtx as { projectStatus?: string }).projectStatus) {
      assertProjectWritable(
        (projectCtx as { projectStatus: string }).projectStatus,
        'invoice_preapproved_milestone',
      );
    }

    const invDate = parsed.invoiceDate ?? todayIso();
    const dueDate = parsed.dueDate ?? addDaysIso(invDate, 15);
    if (dueDate < invDate) {
      throw new AppError('VALIDATION_ERROR', 'Due date cannot precede invoice date.', 422);
    }
    const taxPct = new Decimal(parsed.taxPercent);
    if (taxPct.gt(0) && !parsed.taxLabel?.trim()) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Explicit tax label (e.g. IGST / CGST+SGST) is required when tax percentage is above zero.',
        422,
      );
    }
    const discount = new Decimal(parsed.discountAmount);

    const idemPayloadHash = hashIdempotencyPayload({
      projectId,
      paymentMilestoneId,
      invoiceDate: invDate,
      dueDate,
      taxPercent: taxPct.toFixed(2),
      discountAmount: discount.toFixed(2),
      retentionAmount: parsed.retentionAmount,
      roundingAdjustment: parsed.roundingAdjustment,
    });

    return this.repo.withTransaction(async (tx) => {
      const result = await executeWithIdempotency({
        tx: tx as never,
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'finance.invoice.from_payment_milestone',
        idempotencyKey: parsed.idempotencyKey,
        payloadHash: idemPayloadHash,
        statusCode: 201,
        run: async () => {
          const row = await this.repo.lockPaymentMilestoneForBilling(
            principal.companyId,
            projectId,
            paymentMilestoneId,
            tx,
          );
          if (!row) throw new NotFoundError('Payment schedule row not found.');
          if (row.invoiceId !== null || row.billingStatus === 'invoiced') {
            throw new ConflictError('An invoice has already been generated for this payment milestone.');
          }
          if (row.billingStatus !== 'ready_for_invoicing') {
            throw new AppError(
              'PAYMENT_MILESTONE_NOT_READY',
              `Payment milestone "${row.title}" is in status "${row.billingStatus}" and not ready for invoicing.`,
              409,
            );
          }

          const rowNonCash = new Decimal(row.nonCashAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
          if (rowNonCash.lte(0)) {
            throw new AppError(
              'ZERO_NON_CASH_INVOICE_AMOUNT',
              'This payment milestone has a Non-Cash invoiceable amount of 0.00.',
              422,
            );
          }

          const contractValue = new Decimal(
            projectCtx.originalContractValue ??
              projectCtx.quotationGrandTotal ??
              projectCtx.revisedContractValue ??
              '0',
          );
          const nonCashPct =
            projectCtx.nonCashPercentage !== null && projectCtx.nonCashPercentage !== undefined
              ? new Decimal(projectCtx.nonCashPercentage)
              : new Decimal('100.00');
          const confirmedNonCashTotal =
            projectCtx.cashPercentage !== null &&
            projectCtx.cashPercentage !== undefined &&
            new Decimal(projectCtx.cashPercentage).gt(0)
              ? contractValue
                  .minus(
                    contractValue
                      .mul(new Decimal(projectCtx.cashPercentage))
                      .div(100)
                      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
                  )
                  .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
              : contractValue.mul(nonCashPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

          const capInfo = await this.repo.sumActivePaymentScheduleNonCash(
            principal.companyId,
            projectId,
            tx,
          );
          const nonCashCeiling = confirmedNonCashTotal.plus(capInfo.variationNonCashDelta);
          const taxable = Decimal.max(0, rowNonCash.minus(discount));
          const taxAmt = taxable.mul(taxPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
          const projectedNonCash = new Decimal(capInfo.activePreGstBilled).plus(taxable);

          if (nonCashCeiling.gt(0) && projectedNonCash.gt(nonCashCeiling)) {
            throw new AppError(
              'NON_CASH_CAP_EXCEEDED',
              `Invoicing ${taxable.toFixed(2)} brings total Non-Cash billing (${projectedNonCash.toFixed(2)}) above the confirmed Non-Cash cap (${nonCashCeiling.toFixed(2)}).`,
              422,
            );
          }

          const createPayload = {
            projectId,
            milestoneId: null,
            invoiceDate: invDate,
            dueDate,
            currency: 'INR',
            discountAmount: discount.toFixed(2),
            retentionAmount: parsed.retentionAmount,
            roundingAdjustment: parsed.roundingAdjustment,
            taxBreakdownJson: taxAmt.gt(0)
              ? [
                  {
                    label: parsed.taxLabel!.trim(),
                    ratePercent: taxPct.toFixed(2),
                    taxableAmount: taxable.toFixed(2),
                    taxAmount: taxAmt.toFixed(2),
                  },
                ]
              : [],
            notes:
              parsed.notes ??
              `Payment schedule billing: ${row.title} (${new Decimal(row.billingPercentage).toFixed(2)}% | Non-Cash component: ${rowNonCash.toFixed(2)}).`,
            lines: [
              {
                description: `${row.title} (Non-Cash Invoiceable Amount)`,
                hsnSacCode: parsed.hsnSacCode ?? null,
                quantity: '1.0000',
                unitSymbol: 'LS',
                unitRate: rowNonCash.toFixed(2),
                taxPercent: taxPct.toFixed(2),
              },
            ],
          };

          const created = await this.createInvoice(principal, createPayload, requestId, tx, {
            paymentScheduleRowId: row.id,
          });
          await this.repo.markPaymentMilestoneInvoiced(
            principal.companyId,
            row.id,
            created.invoice.id,
            tx,
          );
          await this.repo.appendAuditEvent(
            {
              companyId: principal.companyId,
              actorUserId: principal.userId,
              action: 'finance.payment_milestone_invoiced',
              targetType: 'project_payment_milestone',
              targetId: row.id,
              requestId,
              metadata: {
                projectId,
                invoiceId: created.invoice.id,
                invoiceNumber: created.invoice.invoiceNumber,
                nonCashAmount: rowNonCash.toFixed(2),
              },
            },
            tx,
          );
          return created as unknown as Record<string, unknown>;
        },
      });
      return result.body as unknown as Awaited<ReturnType<InvoiceService['createInvoice']>>;
    });
  }

  async createInvoiceFromAmcSchedule(
    principal: AuthenticatedPrincipal,
    scheduleId: string,
    payload: unknown = {},
    requestId = 'inv-amc-schedule',
  ) {
    assertFinancePermission(principal, 'finance.invoice.manage');
    const parsed = createInvoiceFromAmcScheduleSchema.parse(payload ?? {});

    const schedCtx = await this.repo.findAmcScheduleForBilling(
      principal.companyId,
      scheduleId,
    );
    if (!schedCtx) throw new NotFoundError('AMC billing schedule installment not found.');
    await assertFinanceProjectScope(this.repo, principal, schedCtx.sourceProjectId);

    const sched = schedCtx.schedule;
    if (sched.billingStatus === 'invoiced' || sched.linkedInvoiceId) {
      throw new ConflictError(
        `AMC billing installment #${sched.installmentNumber} has already been linked to an invoice.`,
      );
    }
    if (schedCtx.contractStatus === 'draft' || schedCtx.contractStatus === 'cancelled') {
      throw new ConflictError(
        `Cannot invoice an AMC contract with status ${schedCtx.contractStatus}.`,
      );
    }

    const invDate = parsed.invoiceDate ?? todayIso();
    const dueDate = parsed.dueDate ?? addDaysIso(invDate, 15);
    if (dueDate < invDate) {
      throw new AppError('VALIDATION_ERROR', 'Due date cannot precede invoice date.', 422);
    }

    const taxPct = new Decimal(parsed.taxPercent);
    if (taxPct.gt(0) && !parsed.taxLabel?.trim()) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Explicit tax label (e.g. IGST / CGST+SGST) is required when tax percentage is above zero.',
        422,
      );
    }

    const discount = new Decimal(parsed.discountAmount);
    const retention = new Decimal(parsed.retentionAmount);
    const rounding = new Decimal(parsed.roundingAdjustment);

    return this.repo.withTransaction(async (tx) => {
      const lockedSchedCtx = await this.repo.findAmcScheduleForBilling(
        principal.companyId,
        scheduleId,
        tx,
        true,
      );
      if (!lockedSchedCtx) {
        throw new NotFoundError('AMC billing schedule installment not found.');
      }
      if (
        lockedSchedCtx.schedule.billingStatus === 'invoiced' ||
        lockedSchedCtx.schedule.linkedInvoiceId
      ) {
        throw new ConflictError(
          `AMC billing installment #${lockedSchedCtx.schedule.installmentNumber} has already been linked to an invoice.`,
        );
      }
      if (
        lockedSchedCtx.schedule.billingStatus === 'cancelled' ||
        lockedSchedCtx.contractStatus === 'draft' ||
        lockedSchedCtx.contractStatus === 'cancelled'
      ) {
        throw new ConflictError(
          `Cannot invoice an AMC installment with contract status ${lockedSchedCtx.contractStatus} / schedule status ${lockedSchedCtx.schedule.billingStatus}.`,
        );
      }

      const lockedSpares = parsed.includeUnbilledSpares
        ? await this.repo.listUnbilledAmcSparesForInvoice(
            principal.companyId,
            lockedSchedCtx.schedule.amcContractId,
            parsed.spareIds,
            tx,
            true,
          )
        : [];

      const lineInputsLocked = [
        {
          description: `${lockedSchedCtx.amcNumber} — AMC Installment #${lockedSchedCtx.schedule.installmentNumber} (Due ${lockedSchedCtx.schedule.dueDate})`,
          hsnSacCode: parsed.hsnSacCode ?? null,
          quantity: '1.0000',
          unitSymbol: 'LS',
          unitRate: new Decimal(lockedSchedCtx.schedule.amount).toFixed(2),
          taxPercent: taxPct.toFixed(2),
        },
        ...lockedSpares.map((spare) => ({
          description: `${spare.itemCode} — ${spare.itemName} (Non-comprehensive AMC Spare)`,
          hsnSacCode: parsed.hsnSacCode ?? null,
          quantity: new Decimal(spare.quantity).toFixed(4),
          unitSymbol: spare.unitSymbol,
          unitRate: new Decimal(spare.unitRate).toFixed(2),
          taxPercent: taxPct.toFixed(2),
        })),
      ];

      const computedLockedLines = lineInputsLocked.map((line, index) => {
        const qty = new Decimal(line.quantity);
        const rate = new Decimal(line.unitRate);
        const lineTaxPct = new Decimal(line.taxPercent);
        const base = qty.mul(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const lineTax = base.mul(lineTaxPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const total = base.plus(lineTax).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        return {
          companyId: principal.companyId,
          lineNumber: index + 1,
          description: line.description,
          hsnSacCode: line.hsnSacCode,
          quantity: qty.toFixed(4),
          unitSymbol: line.unitSymbol,
          unitRate: rate.toFixed(2),
          taxPercent: lineTaxPct.toFixed(2),
          taxAmount: lineTax.toFixed(2),
          lineTotal: total.toFixed(2),
          _base: base,
          _tax: lineTax,
        };
      });

      const lockedSubtotal = computedLockedLines.reduce((acc, l) => acc.plus(l._base), new Decimal(0));
      const lockedTaxTotal = computedLockedLines.reduce((acc, l) => acc.plus(l._tax), new Decimal(0));
      const lockedGrand = lockedSubtotal
        .minus(discount)
        .plus(lockedTaxTotal)
        .plus(rounding)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      if (lockedGrand.lt(0)) {
        throw new AppError('VALIDATION_ERROR', 'Invoice grand total cannot be negative.', 422);
      }

      const lockedTaxable = Decimal.max(0, lockedSubtotal.minus(discount));
      const lockedTaxBreakdown = lockedTaxTotal.gt(0)
        ? [
            {
              label: parsed.taxLabel!.trim(),
              ratePercent: taxPct.toFixed(2),
              taxableAmount: lockedTaxable.toFixed(2),
              taxAmount: lockedTaxTotal.toFixed(2),
            },
          ]
        : [];

      const companyPrefix = await resolveCompanyDocumentPrefix(
        tx as any,
        principal.companyId,
      );
      const invoicePrefix = formatCompanyPrefixedCode(companyPrefix, 'INV');
      const invoiceNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'CUSTOMER_INVOICE',
        invoicePrefix,
        6,
        tx,
      );

      const created = await this.repo.createInvoice(
        {
          companyId: principal.companyId,
          invoiceNumber,
          projectId: lockedSchedCtx.sourceProjectId ?? null,
          amcContractId: lockedSchedCtx.schedule.amcContractId,
          customerId: lockedSchedCtx.customerId,
          milestoneId: null,
          status: 'draft',
          invoiceDate: invDate,
          dueDate,
          currency: lockedSchedCtx.currency,
          subtotal: lockedSubtotal.toFixed(2),
          discountAmount: discount.toFixed(2),
          taxAmount: lockedTaxTotal.toFixed(2),
          retentionAmount: retention.toFixed(2),
          roundingAdjustment: rounding.toFixed(2),
          grandTotal: lockedGrand.toFixed(2),
          creditNoteTotal: '0.00',
          amountPaid: '0.00',
          balanceDue: lockedGrand.toFixed(2),
          taxBreakdownJson: lockedTaxBreakdown,
          notes:
            parsed.notes ??
            `AMC Billing (${lockedSchedCtx.amcNumber} Installment #${lockedSchedCtx.schedule.installmentNumber}${
              lockedSpares.length > 0 ? ` + ${lockedSpares.length} spare part line(s)` : ''
            }).`,
          createdByUserId: principal.userId,
        },
        computedLockedLines.map(({ _base: _b, _tax: _t, ...line }) => line),
        tx,
      );

      await this.repo.linkAmcBillingDraftToInvoice(
        principal.companyId,
        lockedSchedCtx.schedule.id,
        lockedSpares.map((s) => s.id),
        created.invoice.id,
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.invoice_created_from_amc',
          targetType: 'invoice',
          targetId: created.invoice.id,
          requestId,
          metadata: {
            invoiceNumber,
            amcContractId: lockedSchedCtx.schedule.amcContractId,
            scheduleId: lockedSchedCtx.schedule.id,
            spareCount: lockedSpares.length,
            grandTotal: lockedGrand.toFixed(2),
          },
        },
        tx,
      );

      return { ...created, spareIdsIncluded: lockedSpares.map((s) => s.id) };
    });
  }

  async createInvoiceFromAmcSpares(
    principal: AuthenticatedPrincipal,
    contractId: string,
    payload: unknown = {},
    requestId = 'inv-amc-spares',
  ) {
    assertFinancePermission(principal, 'finance.invoice.manage');
    const parsed = createInvoiceFromAmcSparesSchema.parse(payload ?? {});

    const contractCtx = await this.repo.findAmcContractForSpareInvoicing(
      principal.companyId,
      contractId,
    );
    if (!contractCtx) throw new NotFoundError('AMC contract not found.');
    await assertFinanceProjectScope(this.repo, principal, contractCtx.sourceProjectId);

    if (
      contractCtx.contractStatus === 'draft' ||
      contractCtx.contractStatus === 'cancelled'
    ) {
      throw new ConflictError(
        `Cannot invoice spare parts on an AMC contract with status ${contractCtx.contractStatus}.`,
      );
    }

    const invDate = parsed.invoiceDate ?? todayIso();
    const dueDate = parsed.dueDate ?? addDaysIso(invDate, 15);
    if (dueDate < invDate) {
      throw new AppError('VALIDATION_ERROR', 'Due date cannot precede invoice date.', 422);
    }

    const taxPct = new Decimal(parsed.taxPercent);
    if (taxPct.gt(0) && !parsed.taxLabel?.trim()) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Explicit tax label (e.g. IGST / CGST+SGST) is required when tax percentage is above zero.',
        422,
      );
    }

    const discount = new Decimal(parsed.discountAmount);
    const retention = new Decimal(parsed.retentionAmount);
    const rounding = new Decimal(parsed.roundingAdjustment);

    return this.repo.withTransaction(async (tx) => {
      const unbilledSpares = await this.repo.listUnbilledAmcSparesForInvoice(
        principal.companyId,
        contractCtx.id,
        parsed.spareConsumptionIds,
        tx,
        true,
      );
      if (unbilledSpares.length === 0) {
        throw new AppError(
          'NO_UNBILLED_AMC_SPARES',
          'No eligible unbilled spare part consumptions found to invoice.',
          422,
        );
      }

      const computedLines = unbilledSpares.map((spare, index) => {
        const qty = new Decimal(spare.quantity);
        const rate = new Decimal(spare.unitRate);
        const base = qty.mul(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const lineTax = base.mul(taxPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const total = base.plus(lineTax).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        return {
          companyId: principal.companyId,
          lineNumber: index + 1,
          description: `${spare.itemCode} — ${spare.itemName} (AMC Spare Parts)`,
          hsnSacCode: parsed.hsnSacCode ?? null,
          quantity: qty.toFixed(4),
          unitSymbol: spare.unitSymbol,
          unitRate: rate.toFixed(2),
          taxPercent: taxPct.toFixed(2),
          taxAmount: lineTax.toFixed(2),
          lineTotal: total.toFixed(2),
          _base: base,
          _tax: lineTax,
        };
      });

      const subtotal = computedLines.reduce((acc, l) => acc.plus(l._base), new Decimal(0));
      const lineTaxTotal = computedLines.reduce((acc, l) => acc.plus(l._tax), new Decimal(0));
      const grandTotal = subtotal
        .minus(discount)
        .plus(lineTaxTotal)
        .plus(rounding)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (grandTotal.lt(0)) {
        throw new AppError('VALIDATION_ERROR', 'Invoice grand total cannot be negative.', 422);
      }

      const taxable = Decimal.max(0, subtotal.minus(discount));
      const taxBreakdownJson = lineTaxTotal.gt(0)
        ? [
            {
              label: parsed.taxLabel!.trim(),
              ratePercent: taxPct.toFixed(2),
              taxableAmount: taxable.toFixed(2),
              taxAmount: lineTaxTotal.toFixed(2),
            },
          ]
        : [];

      const companyPrefix = await resolveCompanyDocumentPrefix(
        tx as any,
        principal.companyId,
      );
      const invoicePrefix = formatCompanyPrefixedCode(companyPrefix, 'INV');
      const invoiceNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'CUSTOMER_INVOICE',
        invoicePrefix,
        6,
        tx,
      );

      const created = await this.repo.createInvoice(
        {
          companyId: principal.companyId,
          invoiceNumber,
          projectId: contractCtx.sourceProjectId ?? null,
          amcContractId: contractCtx.id,
          customerId: contractCtx.customerId,
          milestoneId: null,
          status: 'draft',
          invoiceDate: invDate,
          dueDate,
          currency: contractCtx.currency,
          subtotal: subtotal.toFixed(2),
          discountAmount: discount.toFixed(2),
          taxAmount: lineTaxTotal.toFixed(2),
          retentionAmount: retention.toFixed(2),
          roundingAdjustment: rounding.toFixed(2),
          grandTotal: grandTotal.toFixed(2),
          creditNoteTotal: '0.00',
          amountPaid: '0.00',
          balanceDue: grandTotal.toFixed(2),
          taxBreakdownJson,
          notes:
            parsed.notes ??
            `Standalone AMC Spares Billing (${contractCtx.amcNumber}, ${unbilledSpares.length} line(s)).`,
          createdByUserId: principal.userId,
        },
        computedLines.map(({ _base: _b, _tax: _t, ...line }) => line),
        tx,
      );

      await this.repo.linkAmcBillingDraftToInvoice(
        principal.companyId,
        null,
        unbilledSpares.map((s) => s.id),
        created.invoice.id,
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.invoice_created_from_amc_spares',
          targetType: 'invoice',
          targetId: created.invoice.id,
          requestId,
          metadata: {
            invoiceNumber,
            amcContractId: contractCtx.id,
            spareCount: unbilledSpares.length,
            grandTotal: grandTotal.toFixed(2),
          },
        },
        tx,
      );

      return { ...created, spareIdsIncluded: unbilledSpares.map((s) => s.id) };
    });
  }

  async cancelInvoice(
    principal: AuthenticatedPrincipal,
    invoiceId: string,
    payload: unknown,
    requestId = 'inv-cancel',
  ) {
    assertFinancePermission(principal, 'finance.invoice.manage');
    const parsed = cancelInvoiceSchema.parse(payload ?? {});

    return this.repo.withTransaction(async (tx) => {
      const locked = await this.repo.findInvoiceById(
        principal.companyId,
        invoiceId,
        tx,
        true,
      );
      if (!locked) throw new NotFoundError('Invoice not found.');
      await assertFinanceProjectScope(this.repo, principal, locked.projectId, tx);

      if (locked.status !== 'draft' && locked.status !== 'pending_approval') {
        throw new ConflictError(
          `Only draft or pending-approval invoices can be cancelled (current status: ${locked.status}). Issued invoices must be reversed via Credit Note.`,
        );
      }
      if (
        parsed.expectedVersion !== undefined &&
        parsed.expectedVersion !== locked.rowVersion
      ) {
        throw new ConflictError('Invoice was modified concurrently.');
      }

      const updated = await this.repo.updateInvoice(
        principal.companyId,
        invoiceId,
        {
          status: 'cancelled',
          balanceDue: '0.00',
        },
        locked.rowVersion,
        tx,
      );
      if (!updated) throw new ConflictError('Concurrent invoice modification detected.');

      let reopenedAmc = {
        reopenedScheduleIds: [] as string[],
        reopenedSpareIds: [] as string[],
      };
      if (
        locked.amcContractId &&
        typeof this.repo.reopenAmcBillingOnInvoiceCancelOrCreditNote === 'function'
      ) {
        reopenedAmc = await this.repo.reopenAmcBillingOnInvoiceCancelOrCreditNote(
          principal.companyId,
          locked.id,
          tx,
        );
      }

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.invoice_cancelled',
          targetType: 'invoice',
          targetId: invoiceId,
          requestId,
          metadata: {
            invoiceNumber: locked.invoiceNumber,
            reason: parsed.reason,
            amcContractId: locked.amcContractId,
            reopenedSchedulesCount: reopenedAmc.reopenedScheduleIds.length,
            reopenedSparesCount: reopenedAmc.reopenedSpareIds.length,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async approveAndIssueInvoice(
    principal: AuthenticatedPrincipal,
    invoiceId: string,
    payload: unknown = {},
    requestId = 'inv-issue',
  ) {
    assertFinancePermission(principal, 'finance.invoice.approve');
    const parsed = versionGuardSchema.parse(payload ?? {});

    const detail = await this.repo.findInvoiceDetail(principal.companyId, invoiceId);
    if (!detail) throw new NotFoundError('Invoice not found.');
    await assertFinanceProjectScope(this.repo, principal, detail.invoice.projectId);

    const inv = detail.invoice;
    if (inv.status !== 'draft' && inv.status !== 'pending_approval') {
      throw new ConflictError(`Invoice ${inv.invoiceNumber} is already ${inv.status} and immutable.`);
    }
    if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== inv.rowVersion) {
      throw new ConflictError('Invoice has been modified by another user. Reload and retry.');
    }

    const { administratorOverride } = assertNonSelfApproval(
      principal,
      inv.createdByUserId,
      'approve and issue',
    );

    let countersignId: string | null = null;
    if (administratorOverride) {
      const checkResult = await this.repo.withTransaction((checkTx) =>
        assertAdminDualApprovalInTx(checkTx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'invoice',
          entityId: invoiceId,
          action: 'finance.invoice_issued',
          amount: inv.grandTotal,
          currency: inv.currency,
          payload: {
            invoiceId,
            rowVersion: inv.rowVersion,
            grandTotal: inv.grandTotal,
          },
          requestId,
        }),
      );
      countersignId = checkResult.countersignId;
    }

    const pdfBytes = await getPdfTemplates().invoicePdf({
      invoiceNumber: inv.invoiceNumber,
      status: 'issued',
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate,
      currency: inv.currency,
      companyName: detail.companyName,
      projectNumber: detail.projectNumber,
      projectTitle: detail.projectTitle,
      customer: {
        displayName: detail.customerDisplayName,
        legalName: detail.customerLegalName,
        gstin: detail.customerGstin,
        billingAddress: detail.customerBillingAddress,
      },
      milestoneLabel: detail.milestoneNumber
        ? `${detail.milestoneNumber} — ${detail.milestoneName}`
        : null,
      subtotal: inv.subtotal,
      discountAmount: inv.discountAmount,
      taxAmount: inv.taxAmount,
      retentionAmount: inv.retentionAmount,
      roundingAdjustment: inv.roundingAdjustment,
      grandTotal: inv.grandTotal,
      notes: inv.notes,
      taxBreakdown: detail.invoice.taxBreakdownJson ?? [],
      lines: detail.lines.map((l) => ({
        lineNumber: l.lineNumber,
        description: l.description,
        hsnSacCode: l.hsnSacCode,
        quantity: l.quantity,
        unitSymbol: l.unitSymbol,
        unitRate: l.unitRate,
        taxPercent: l.taxPercent,
        taxAmount: l.taxAmount,
        lineTotal: l.lineTotal,
      })),
    }, principal.companyId);

    const { storageName, absolutePath } = await resolvePrivateDocumentPath({
      entityName: detail.projectTitle || detail.customerLegalName || detail.customerDisplayName,
      subfolder: 'finance',
      generatedFilename: `${randomUUID()}.pdf`,
    });
    const checksumSha256 = createHash('sha256').update(pdfBytes).digest('hex');
    await writeFile(absolutePath, pdfBytes);

    try {
      return await this.repo.withTransaction(async (tx) => {
        const locked = await this.repo.findInvoiceById(principal.companyId, invoiceId, tx, true);
        if (!locked) throw new NotFoundError('Invoice not found.');
        if (locked.status !== 'draft' && locked.status !== 'pending_approval') {
          throw new ConflictError('Invoice status changed before issue.');
        }

        const updated = await this.repo.updateInvoice(
          principal.companyId,
          invoiceId,
          {
            status: 'issued',
            approvedByUserId: principal.userId,
            issuedAt: new Date(),
            pdfStorageName: storageName,
            pdfChecksumSha256: checksumSha256,
          },
          locked.rowVersion,
          tx,
        );
        if (!updated) throw new ConflictError('Concurrent invoice modification detected.');

        if (locked.milestoneId) {
          await this.repo.markMilestoneInvoiced(principal.companyId, locked.milestoneId, tx);
        }
        if (locked.amcContractId) {
          await this.repo.markAmcBillingInvoiced(principal.companyId, locked.id, tx);
        }

        await this.repo.appendAuditEvent(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'finance.invoice_issued',
            targetType: 'invoice',
            targetId: invoiceId,
            requestId,
            metadata: {
              invoiceNumber: locked.invoiceNumber,
              grandTotal: locked.grandTotal,
              pdfChecksumSha256: checksumSha256,
              administratorOverride,
              countersignId,
            },
          },
          tx,
        );

        return updated;
      });
    } catch (error) {
      await removePrivateFile(storageName).catch(() => undefined);
      throw error;
    }
  }

  async getInvoicePdfFile(principal: AuthenticatedPrincipal, invoiceId: string) {
    assertFinancePermission(principal, 'finance.invoice.read');
    const inv = await this.repo.findInvoiceById(principal.companyId, invoiceId);
    if (!inv) throw new NotFoundError('Invoice not found.');
    await assertFinanceProjectScope(this.repo, principal, inv.projectId);
    if (!inv.pdfStorageName) {
      throw new NotFoundError('Invoice PDF has not been generated yet. Issue the invoice first.');
    }
    return {
      filePath: resolvePrivateFile(inv.pdfStorageName),
      filename: `${inv.invoiceNumber}.pdf`,
      mimeType: 'application/pdf',
    };
  }

  async createCreditNote(
    principal: AuthenticatedPrincipal,
    payload: unknown,
    requestId = 'cn-create',
  ) {
    assertFinancePermission(principal, 'finance.invoice.manage');
    const parsed = createCreditNoteSchema.parse(payload);

    const inv = await this.repo.findInvoiceById(principal.companyId, parsed.invoiceId);
    if (!inv) throw new NotFoundError('Parent invoice not found.');
    await assertFinanceProjectScope(this.repo, principal, inv.projectId);

    if (inv.status !== 'issued' && inv.status !== 'partially_paid') {
      throw new ConflictError(
        `Credit notes can only be raised against issued or partially paid invoices (current: ${inv.status}).`,
      );
    }

    const subtotal = new Decimal(parsed.subtotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const taxAmount = new Decimal(parsed.taxAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const totalAmount = subtotal.plus(taxAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (totalAmount.lte(0)) {
      throw new AppError('VALIDATION_ERROR', 'Credit note total must be greater than zero.', 422);
    }
    if (totalAmount.gt(new Decimal(inv.balanceDue))) {
      throw new AppError(
        'CREDIT_EXCEEDS_BALANCE',
        `Credit note amount (${totalAmount.toFixed(2)}) exceeds invoice balance due (${inv.balanceDue}).`,
        422,
      );
    }

    const created = await this.repo.withTransaction(async (tx) => {
      const creditNoteNumber = await this.repo.allocateDocumentNumber(
        principal.companyId,
        'CREDIT_NOTE',
        'FS-CN',
        6,
        tx,
      );

      const cn = await this.repo.createCreditNote(
        {
          creditNoteNumber,
          companyId: principal.companyId,
          invoiceId: inv.id,
          projectId: inv.projectId,
          amcContractId: inv.amcContractId,
          customerId: inv.customerId,
          status: 'draft',
          creditDate: parsed.creditDate,
          reason: parsed.reason,
          subtotal: subtotal.toFixed(2),
          taxAmount: taxAmount.toFixed(2),
          totalAmount: totalAmount.toFixed(2),
          createdByUserId: principal.userId,
        },
        tx,
      );

      await this.repo.appendAuditEvent(
        {
          companyId: principal.companyId,
          actorUserId: principal.userId,
          action: 'finance.credit_note_created',
          targetType: 'credit_note',
          targetId: cn.id,
          requestId,
          metadata: {
            creditNoteNumber,
            invoiceId: inv.id,
            totalAmount: cn.totalAmount,
          },
        },
        tx,
      );

      return cn;
    });

    if (parsed.issueImmediately) {
      return this.issueCreditNote(principal, created.id, { expectedVersion: created.rowVersion }, requestId);
    }
    return created;
  }

  async issueCreditNote(
    principal: AuthenticatedPrincipal,
    creditNoteId: string,
    payload: unknown = {},
    requestId = 'cn-issue',
  ) {
    assertFinancePermission(principal, 'finance.invoice.approve');
    const parsed = versionGuardSchema.parse(payload ?? {});

    const cn = await this.repo.findCreditNoteById(principal.companyId, creditNoteId);
    if (!cn) throw new NotFoundError('Credit note not found.');
    await assertFinanceProjectScope(this.repo, principal, cn.projectId);

    if (cn.status !== 'draft') {
      throw new ConflictError(`Credit note ${cn.creditNoteNumber} is already ${cn.status} and immutable.`);
    }
    if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== cn.rowVersion) {
      throw new ConflictError('Credit note has been modified. Reload and retry.');
    }

    const { administratorOverride } = assertNonSelfApproval(
      principal,
      cn.createdByUserId,
      'issue',
    );

    const invDetail = await this.repo.findInvoiceDetail(principal.companyId, cn.invoiceId);
    if (!invDetail) throw new NotFoundError('Parent invoice not found.');

    let countersignId: string | null = null;
    if (administratorOverride) {
      const checkResult = await this.repo.withTransaction((checkTx) =>
        assertAdminDualApprovalInTx(checkTx, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'credit_note',
          entityId: creditNoteId,
          action: 'finance.credit_note_issued',
          amount: cn.totalAmount,
          currency: invDetail.invoice.currency,
          payload: {
            creditNoteId,
            invoiceId: cn.invoiceId,
            rowVersion: cn.rowVersion,
            totalAmount: cn.totalAmount,
          },
          reason: cn.reason,
          requestId,
        }),
      );
      countersignId = checkResult.countersignId;
    }

    const pdfBytes = await getPdfTemplates().creditNotePdf({
      creditNoteNumber: cn.creditNoteNumber,
      status: 'issued',
      creditDate: cn.creditDate,
      invoiceNumber: invDetail.invoice.invoiceNumber,
      companyName: invDetail.companyName,
      projectNumber: invDetail.projectNumber,
      projectTitle: invDetail.projectTitle,
      customerName: invDetail.customerLegalName || invDetail.customerDisplayName,
      customerGstin: invDetail.customerGstin,
      reason: cn.reason,
      currency: invDetail.invoice.currency,
      subtotal: cn.subtotal,
      taxAmount: cn.taxAmount,
      totalAmount: cn.totalAmount,
    }, principal.companyId);

    const { storageName, absolutePath } = await resolvePrivateDocumentPath({
      entityName: invDetail.projectTitle || invDetail.customerLegalName || invDetail.customerDisplayName,
      subfolder: 'finance',
      generatedFilename: `${randomUUID()}.pdf`,
    });
    const checksumSha256 = createHash('sha256').update(pdfBytes).digest('hex');
    await writeFile(absolutePath, pdfBytes);

    try {
      return await this.repo.withTransaction(async (tx) => {
        const lockedCn = await this.repo.findCreditNoteById(principal.companyId, creditNoteId, tx, true);
        const lockedInv = await this.repo.findInvoiceById(principal.companyId, cn.invoiceId, tx, true);
        if (!lockedCn || !lockedInv) throw new NotFoundError('Credit note or invoice not found.');
        if (lockedCn.status !== 'draft') {
          throw new ConflictError('Credit note was already issued.');
        }

        const cnTotal = new Decimal(lockedCn.totalAmount);
        const invBalance = new Decimal(lockedInv.balanceDue);
        if (cnTotal.gt(invBalance)) {
          throw new AppError(
            'CREDIT_EXCEEDS_BALANCE',
            'Credit note exceeds remaining invoice balance due.',
            422,
          );
        }

        const nextBalance = invBalance.minus(cnTotal).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const nextCnTotal = new Decimal(lockedInv.creditNoteTotal)
          .plus(cnTotal)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const nextInvStatus = nextBalance.eq(0) ? 'paid' : lockedInv.status;

        await this.repo.updateInvoice(
          principal.companyId,
          lockedInv.id,
          {
            creditNoteTotal: nextCnTotal.toFixed(2),
            balanceDue: nextBalance.toFixed(2),
            status: nextInvStatus,
          },
          lockedInv.rowVersion,
          tx,
        );

        const issuedCn = await this.repo.updateCreditNote(
          principal.companyId,
          creditNoteId,
          {
            status: 'issued',
            approvedByUserId: principal.userId,
            issuedAt: new Date(),
            pdfStorageName: storageName,
            pdfChecksumSha256: checksumSha256,
          },
          lockedCn.rowVersion,
          tx,
        );

        const invGrand = new Decimal(lockedInv.grandTotal);
        if (lockedInv.paymentScheduleRowId && nextCnTotal.gte(invGrand)) {
          const reopenedRow = await this.repo.reopenPaymentMilestoneOnFullCreditNote(
            principal.companyId,
            lockedInv.paymentScheduleRowId,
            lockedInv.id,
            tx,
          );
          if (reopenedRow) {
            await this.repo.appendAuditEvent(
              {
                companyId: principal.companyId,
                actorUserId: principal.userId,
                action: 'payment_schedule.row_reopened_by_credit_note',
                targetType: 'project_payment_milestone',
                targetId: reopenedRow.id,
                requestId,
                metadata: {
                  projectId: lockedInv.projectId,
                  invoiceId: lockedInv.id,
                  creditNoteId,
                  creditNoteNumber: lockedCn.creditNoteNumber,
                },
              },
              tx,
            );
          }
        }

        if (
          lockedInv.amcContractId &&
          nextCnTotal.gte(invGrand) &&
          typeof this.repo.reopenAmcBillingOnInvoiceCancelOrCreditNote === 'function'
        ) {
          const reopenedAmc =
            await this.repo.reopenAmcBillingOnInvoiceCancelOrCreditNote(
              principal.companyId,
              lockedInv.id,
              tx,
            );
          if (
            reopenedAmc.reopenedScheduleIds.length > 0 ||
            reopenedAmc.reopenedSpareIds.length > 0
          ) {
            await this.repo.appendAuditEvent(
              {
                companyId: principal.companyId,
                actorUserId: principal.userId,
                action: 'amc.billing_reopened_by_credit_note',
                targetType: 'amc_contract',
                targetId: lockedInv.amcContractId,
                requestId,
                metadata: {
                  invoiceId: lockedInv.id,
                  creditNoteId,
                  creditNoteNumber: lockedCn.creditNoteNumber,
                  reopenedScheduleIds: reopenedAmc.reopenedScheduleIds,
                  reopenedSpareIds: reopenedAmc.reopenedSpareIds,
                },
              },
              tx,
            );
          }
        }

        await this.repo.appendAuditEvent(
          {
            companyId: principal.companyId,
            actorUserId: principal.userId,
            action: 'finance.credit_note_issued',
            targetType: 'credit_note',
            targetId: creditNoteId,
            requestId,
            metadata: {
              creditNoteNumber: lockedCn.creditNoteNumber,
              invoiceId: lockedInv.id,
              totalAmount: lockedCn.totalAmount,
              administratorOverride,
              countersignId,
            },
          },
          tx,
        );

        return issuedCn!;
      });
    } catch (error) {
      await removePrivateFile(storageName).catch(() => undefined);
      throw error;
    }
  }

  async getCreditNotePdfFile(principal: AuthenticatedPrincipal, creditNoteId: string) {
    assertFinancePermission(principal, 'finance.invoice.read');
    const cn = await this.repo.findCreditNoteById(principal.companyId, creditNoteId);
    if (!cn) throw new NotFoundError('Credit note not found.');
    await assertFinanceProjectScope(this.repo, principal, cn.projectId);
    if (!cn.pdfStorageName) {
      throw new NotFoundError('Credit note PDF has not been generated yet.');
    }
    return {
      filePath: resolvePrivateFile(cn.pdfStorageName),
      filename: `${cn.creditNoteNumber}.pdf`,
      mimeType: 'application/pdf',
    };
  }
}
