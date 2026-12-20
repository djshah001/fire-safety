import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { AppError, NotFoundError } from '../../core/errors/appError.js';
import { hasPermission } from '../auth/auth.middleware.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  invoices,
  projectCommercialBaselines,
  projectMilestones,
  projectPaymentMilestones,
  projects,
  quotationRevisions,
  receipts,
} from '../../infrastructure/database/schema/index.js';
import { recordAuditEvent } from '../platform/auditWriter.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { assertActiveProjectMemberAccess } from '../projects/project.repository.js';
import { assertProjectWritable } from '../projects/projectWriteLock.js';

export const paymentTriggerTypeSchema = z.enum([
  'on_project_start',
  'on_milestone_complete',
  'on_gate_verified',
  'variation',
]);

export const paymentTriggerGateCodeSchema = z.enum([
  'pod_delivery',
  'noc_accepted',
  'handover_certified',
]);

const moneyStringSchema = z
  .string()
  .trim()
  .regex(/^-?\d+(\.\d{1,2})?$/, 'Must be a decimal with up to 2 decimal places.');

const positiveOrZeroMoneySchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'Must be a non-negative decimal with up to 2 decimal places.');

const percentageStringSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'Percentage must have up to 2 decimal places.');

export const paymentScheduleStartRowSchema = z
  .object({
    title: z.string().trim().min(2).max(180),
    billingPercentage: percentageStringSchema,
    triggerType: paymentTriggerTypeSchema,
    linkedMilestoneId: z.string().uuid().optional().nullable(),
    requiredGateType: paymentTriggerGateCodeSchema.optional().nullable(),
    nonCashAmount: positiveOrZeroMoneySchema.optional(),
    cashAmount: positiveOrZeroMoneySchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.triggerType === 'on_gate_verified' && !val.requiredGateType) {
      ctx.addIssue({
        code: 'custom',
        path: ['requiredGateType'],
        message: 'Required gate type is required for "On Gate Verified" trigger.',
      });
    }
  });

export const createPaymentMilestoneSchema = z.object({
  title: z.string().trim().min(2).max(180),
  billingPercentage: percentageStringSchema.optional(),
  percentage: percentageStringSchema.optional(),
  amount: moneyStringSchema.optional(),
  nonCashAmount: positiveOrZeroMoneySchema.optional(),
  cashAmount: positiveOrZeroMoneySchema.optional(),
  triggerType: paymentTriggerTypeSchema,
  linkedMilestoneId: z.string().uuid().optional().nullable(),
  requiredGateType: paymentTriggerGateCodeSchema.optional().nullable(),
});

export const updatePaymentMilestoneSchema = z.object({
  expectedVersion: z.coerce.number().int().min(1),
  title: z.string().trim().min(2).max(180).optional(),
  billingPercentage: percentageStringSchema.optional(),
  percentage: percentageStringSchema.optional(),
  amount: moneyStringSchema.optional(),
  nonCashAmount: positiveOrZeroMoneySchema.optional(),
  cashAmount: positiveOrZeroMoneySchema.optional(),
  triggerType: paymentTriggerTypeSchema.optional(),
  linkedMilestoneId: z.string().uuid().optional().nullable(),
  requiredGateType: paymentTriggerGateCodeSchema.optional().nullable(),
  orderIndex: z.coerce.number().int().min(1).optional(),
});

export type PaymentTriggerType = z.infer<typeof paymentTriggerTypeSchema>;
export type PaymentTriggerGateCode = z.infer<typeof paymentTriggerGateCodeSchema>;

export interface PaymentScheduleStartRowInput {
  title: string;
  billingPercentage: string;
  triggerType: PaymentTriggerType;
  linkedMilestoneId?: string | null;
  requiredGateType?: PaymentTriggerGateCode | null;
  nonCashAmount?: string;
  cashAmount?: string;
}

export function deriveContractSplits(
  contractValueInput: string | number,
  nonCashPctInput?: string | number | null,
  cashPctInput?: string | number | null,
) {
  const total = new Decimal(contractValueInput || '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const hasExplicit =
    nonCashPctInput !== null &&
    nonCashPctInput !== undefined &&
    cashPctInput !== null &&
    cashPctInput !== undefined;

  const nonCashPct = hasExplicit
    ? new Decimal(nonCashPctInput!).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    : new Decimal('100.00');
  const cashPct = hasExplicit
    ? new Decimal(cashPctInput!).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    : new Decimal('0.00');

  const confirmedCashTotal = cashPct.gt(0)
    ? total.mul(cashPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    : new Decimal('0.00');
  const confirmedNonCashTotal = total
    .minus(confirmedCashTotal)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    originalContractValue: total,
    nonCashPercentage: nonCashPct,
    cashPercentage: cashPct,
    confirmedNonCashTotal,
    confirmedCashTotal,
  };
}

export function allocateAmountsAcrossRows(
  percentages: string[],
  contractValue: Decimal,
  confirmedNonCashTotal: Decimal,
): Array<{ billingPercentage: string; amount: string; nonCashAmount: string; cashAmount: string }> {
  if (percentages.length === 0) return [];
  const pctDecimals = percentages.map((p) =>
    new Decimal(p).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
  );

  let runningAmount = new Decimal(0);
  let runningNonCash = new Decimal(0);
  const nonCashRatio = contractValue.gt(0)
    ? confirmedNonCashTotal.div(contractValue)
    : new Decimal(1);

  return pctDecimals.map((pct, idx) => {
    const isLast = idx === pctDecimals.length - 1;
    const rowAmt = isLast
      ? contractValue.minus(runningAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : contractValue.mul(pct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    runningAmount = runningAmount.plus(rowAmt);

    let rowNonCash = isLast
      ? confirmedNonCashTotal.minus(runningNonCash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : rowAmt.mul(nonCashRatio).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    rowNonCash = Decimal.max(0, Decimal.min(rowAmt, rowNonCash));
    runningNonCash = runningNonCash.plus(rowNonCash);
    const rowCash = rowAmt.minus(rowNonCash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    return {
      billingPercentage: pct.toFixed(2),
      amount: rowAmt.toFixed(2),
      nonCashAmount: rowNonCash.toFixed(2),
      cashAmount: rowCash.toFixed(2),
    };
  });
}

function buildDefaultRowsTemplate(): PaymentScheduleStartRowInput[] {
  return [
    {
      title: 'Advance / Mobilization Payment',
      billingPercentage: '50.00',
      triggerType: 'on_project_start',
    },
    {
      title: 'Material Delivery at Site (POD)',
      billingPercentage: '30.00',
      triggerType: 'on_gate_verified',
      requiredGateType: 'pod_delivery',
    },
    {
      title: 'Installation, Testing & Fire NOC',
      billingPercentage: '15.00',
      triggerType: 'on_gate_verified',
      requiredGateType: 'noc_accepted',
    },
    {
      title: 'Final Commissioning & Handover',
      billingPercentage: '5.00',
      triggerType: 'on_gate_verified',
      requiredGateType: 'handover_certified',
    },
  ];
}

function validateTriggerInvariant(input: {
  triggerType: PaymentTriggerType;
  linkedMilestoneId?: string | null;
  requiredGateType?: string | null;
}) {
  if (input.triggerType === 'on_milestone_complete' && !input.linkedMilestoneId) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Linked execution milestone is required when triggerType is "on_milestone_complete".',
      422,
    );
  }
  if (input.triggerType === 'on_gate_verified' && !input.requiredGateType) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Required gate type is required when triggerType is "on_gate_verified".',
      422,
    );
  }
}

export class PaymentScheduleService {
  constructor(private readonly database: Database = db) {}

  private assertReadPermission(principal: AuthenticatedPrincipal) {
    if (
      !hasPermission(principal, 'project.execution.read') &&
      !hasPermission(principal, 'project.task.manage') &&
      !hasPermission(principal, 'finance.invoice.read') &&
      !hasPermission(principal, 'finance.invoice.manage')
    ) {
      throw new AppError(
        'FORBIDDEN',
        'Permission required: project.execution.read or finance.invoice.read.',
        403,
      );
    }
  }

  private assertManagePermission(principal: AuthenticatedPrincipal) {
    if (
      !hasPermission(principal, 'project.task.manage') &&
      !hasPermission(principal, 'finance.invoice.manage')
    ) {
      throw new AppError(
        'FORBIDDEN',
        'Permission required: project.task.manage or finance.invoice.manage.',
        403,
      );
    }
  }

  private async getProjectBaselineContext(
    executor: DatabaseExecutor,
    companyId: string,
    projectId: string,
  ) {
    const [ctx] = await executor
      .select({
        projectId: projects.id,
        status: projects.status,
        billingMode: projects.billingMode,
        originalContractValue: projectCommercialBaselines.originalContractValue,
        variationCostDelta: projectCommercialBaselines.variationCostDelta,
        revisedContractValue: projectCommercialBaselines.revisedContractValue,
        quotationGrandTotal: quotationRevisions.grandTotal,
        nonCashPercentage: quotationRevisions.nonCashPercentage,
        cashPercentage: quotationRevisions.cashPercentage,
      })
      .from(projects)
      .leftJoin(projectCommercialBaselines, eq(projectCommercialBaselines.projectId, projects.id))
      .leftJoin(
        quotationRevisions,
        eq(quotationRevisions.id, projectCommercialBaselines.quotationRevisionId),
      )
      .where(and(eq(projects.companyId, companyId), eq(projects.id, projectId)))
      .limit(1);
    if (!ctx) throw new NotFoundError('Project not found.');
    return ctx;
  }

  async createDefaultPaymentScheduleInTx(
    tx: DatabaseExecutor,
    params: {
      companyId: string;
      projectId: string;
      actorUserId: string;
      contractValue: string;
      nonCashPercentage?: string | null;
      cashPercentage?: string | null;
      paymentTerms?: string | null;
      customRows?: PaymentScheduleStartRowInput[];
      requestId?: string;
    },
  ) {
    const rowsInput =
      params.customRows && params.customRows.length > 0
        ? params.customRows
        : buildDefaultRowsTemplate();

    const pctSum = rowsInput.reduce(
      (s, r) => s.plus(new Decimal(r.billingPercentage)),
      new Decimal(0),
    );
    if (pctSum.minus(100).abs().gt('0.05')) {
      throw new AppError(
        'PAYMENT_SCHEDULE_SUM_INVALID',
        `Payment schedule percentages must total 100.00% (currently ${pctSum.toFixed(2)}%).`,
        422,
      );
    }

    const splits = deriveContractSplits(
      params.contractValue,
      params.nonCashPercentage,
      params.cashPercentage,
    );
    const allocated = allocateAmountsAcrossRows(
      rowsInput.map((r) => r.billingPercentage),
      splits.originalContractValue,
      splits.confirmedNonCashTotal,
    );

    const values = rowsInput.map((r, idx) => {
      const calc = allocated[idx]!;
      const linkedMilestoneId = r.linkedMilestoneId ?? null;
      const needsTriggerRelink = r.triggerType === 'on_milestone_complete' && !linkedMilestoneId;
      const isInitiallyReady = !needsTriggerRelink && r.triggerType === 'on_project_start';

      const nonCash = r.nonCashAmount ? new Decimal(r.nonCashAmount).toFixed(2) : calc.nonCashAmount;
      const cash = r.cashAmount ? new Decimal(r.cashAmount).toFixed(2) : calc.cashAmount;
      const rowTotal =
        r.nonCashAmount || r.cashAmount
          ? new Decimal(nonCash).plus(cash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
          : calc.amount;

      return {
        companyId: params.companyId,
        projectId: params.projectId,
        orderIndex: idx + 1,
        rowType: 'base_contract' as const,
        title: r.title.trim(),
        billingPercentage: calc.billingPercentage,
        amount: rowTotal,
        nonCashAmount: nonCash,
        cashAmount: cash,
        triggerType: r.triggerType,
        linkedMilestoneId,
        requiredGateType:
          r.triggerType === 'on_gate_verified' ? (r.requiredGateType ?? null) : null,
        needsTriggerRelink,
        billingStatus: isInitiallyReady
          ? ('ready_for_invoicing' as const)
          : ('pending' as const),
      };
    });

    const inserted = await tx.insert(projectPaymentMilestones).values(values).returning();

    await recordAuditEvent(tx, {
      companyId: params.companyId,
      actorUserId: params.actorUserId,
      action: 'payment_schedule.initialized',
      targetType: 'project',
      targetId: params.projectId,
      requestId: params.requestId ?? `pm-init-${params.projectId}`,
      metadata: {
        rowCount: inserted.length,
        originalContractValue: splits.originalContractValue.toFixed(2),
        confirmedNonCashTotal: splits.confirmedNonCashTotal.toFixed(2),
        confirmedCashTotal: splits.confirmedCashTotal.toFixed(2),
      },
    });

    return inserted;
  }

  async list(principal: AuthenticatedPrincipal, projectId: string) {
    this.assertReadPermission(principal);
    const access = await assertActiveProjectMemberAccess(
      this.database,
      principal.companyId,
      principal.userId,
      projectId,
      'project.read',
    );
    if (!access) {
      throw new AppError('FORBIDDEN', 'You do not have access to this project.', 403);
    }

    const ctx = await this.getProjectBaselineContext(this.database, principal.companyId, projectId);
    const rows = await this.database
      .select({
        row: projectPaymentMilestones,
        linkedMilestoneNumber: projectMilestones.milestoneNumber,
        linkedMilestoneName: projectMilestones.name,
        invoiceNumber: invoices.invoiceNumber,
        invoiceStatus: invoices.status,
        invoiceGrandTotal: invoices.grandTotal,
        invoiceCreditNoteTotal: invoices.creditNoteTotal,
      })
      .from(projectPaymentMilestones)
      .leftJoin(projectMilestones, eq(projectMilestones.id, projectPaymentMilestones.linkedMilestoneId))
      .leftJoin(invoices, eq(invoices.id, projectPaymentMilestones.invoiceId))
      .where(
        and(
          eq(projectPaymentMilestones.companyId, principal.companyId),
          eq(projectPaymentMilestones.projectId, projectId),
        ),
      )
      .orderBy(asc(projectPaymentMilestones.orderIndex), asc(projectPaymentMilestones.createdAt));

    const contractValueStr = ctx.originalContractValue ?? ctx.quotationGrandTotal ?? '0.00';
    const splits = deriveContractSplits(
      contractValueStr,
      ctx.nonCashPercentage,
      ctx.cashPercentage,
    );

    const activeInvoices = await this.database
      .select({
        subtotal: invoices.subtotal,
        discountAmount: invoices.discountAmount,
        grandTotal: invoices.grandTotal,
        creditNoteTotal: invoices.creditNoteTotal,
      })
      .from(invoices)
      .where(
        and(
          eq(invoices.companyId, principal.companyId),
          eq(invoices.projectId, projectId),
          ne(invoices.status, 'cancelled'),
        ),
      );

    let totalInvoicedNonCash = new Decimal(0);
    for (const inv of activeInvoices) {
      const grand = new Decimal(inv.grandTotal ?? '0');
      const cn = new Decimal(inv.creditNoteTotal ?? '0');
      if (cn.gte(grand) && grand.gt(0)) continue;
      totalInvoicedNonCash = totalInvoicedNonCash
        .plus(inv.subtotal ?? '0')
        .minus(inv.discountAmount ?? '0');
    }

    const cashReceiptRows = await this.database
      .select({ amount: receipts.amount })
      .from(receipts)
      .where(
        and(
          eq(receipts.companyId, principal.companyId),
          eq(receipts.projectId, projectId),
          eq(receipts.paymentBucket, 'cash'),
          sql`${receipts.status} in ('recorded', 'verified')`,
        ),
      );
    const totalCashCollected = cashReceiptRows.reduce(
      (s, r) => s.plus(r.amount ?? '0'),
      new Decimal(0),
    );

    let basePctSum = new Decimal(0);
    let totalScheduledAmount = new Decimal(0);
    let variationNonCashDelta = new Decimal(0);
    let totalCashScheduled = new Decimal(0);

    for (const item of rows) {
      totalScheduledAmount = totalScheduledAmount.plus(item.row.amount);
      totalCashScheduled = totalCashScheduled.plus(item.row.cashAmount);
      if (item.row.rowType === 'base_contract') {
        basePctSum = basePctSum.plus(item.row.billingPercentage);
      } else if (
        item.row.rowType === 'variation_addition' ||
        item.row.rowType === 'variation_credit'
      ) {
        variationNonCashDelta = variationNonCashDelta.plus(item.row.nonCashAmount);
      }
    }

    const nonCashCap = splits.confirmedNonCashTotal.plus(variationNonCashDelta);
    const remainingNonCashCap = Decimal.max(0, nonCashCap.minus(totalInvoicedNonCash));

    return {
      billingMode: ctx.billingMode,
      summary: {
        originalContractValue: splits.originalContractValue.toFixed(2),
        variationCostDelta: new Decimal(ctx.variationCostDelta ?? '0.00').toFixed(2),
        revisedContractValue: new Decimal(
          ctx.revisedContractValue ?? contractValueStr,
        ).toFixed(2),
        nonCashPercentage: splits.nonCashPercentage.toFixed(2),
        cashPercentage: splits.cashPercentage.toFixed(2),
        confirmedNonCashTotal: splits.confirmedNonCashTotal.toFixed(2),
        confirmedCashTotal: splits.confirmedCashTotal.toFixed(2),
        nonCashCeiling: nonCashCap.toFixed(2),
        totalInvoicedNonCash: totalInvoicedNonCash.toFixed(2),
        remainingNonCashCap: remainingNonCashCap.toFixed(2),
        baseContractPercentSum: basePctSum.toFixed(2),
        totalScheduledAmount: totalScheduledAmount.toFixed(2),
        totalCashScheduled: totalCashScheduled.toFixed(2),
        totalCashCollected: totalCashCollected.toFixed(2),
      },
      rows: rows.map((r) => ({
        ...r.row,
        linkedMilestoneNumber: r.linkedMilestoneNumber ?? null,
        linkedMilestoneName: r.linkedMilestoneName ?? null,
        invoiceNumber: r.invoiceNumber ?? null,
        invoiceStatus: r.invoiceStatus ?? null,
        invoiceGrandTotal: r.invoiceGrandTotal ?? null,
        invoiceCreditNoteTotal: r.invoiceCreditNoteTotal ?? null,
      })),
    };
  }

  async createRow(
    principal: AuthenticatedPrincipal,
    projectId: string,
    payload: unknown,
    requestId = 'pm-create',
  ) {
    this.assertManagePermission(principal);
    const parsed = createPaymentMilestoneSchema.parse(payload);
    validateTriggerInvariant({
      triggerType: parsed.triggerType,
      linkedMilestoneId: parsed.linkedMilestoneId,
      requiredGateType: parsed.requiredGateType,
    });

    const access = await assertActiveProjectMemberAccess(
      this.database,
      principal.companyId,
      principal.userId,
      projectId,
      'project.read',
    );
    if (!access) throw new AppError('FORBIDDEN', 'No access to this project.', 403);

    return this.database.transaction(async (tx) => {
      const ctx = await this.getProjectBaselineContext(tx, principal.companyId, projectId);
      assertProjectWritable(ctx.status, 'payment_schedule_manage');
      if (ctx.billingMode !== 'payment_schedule') {
        throw new AppError(
          'PAYMENT_SCHEDULE_DISABLED',
          'This project uses Legacy Execution Milestone billing.',
          409,
        );
      }

      if (parsed.linkedMilestoneId) {
        const [ms] = await tx
          .select({ id: projectMilestones.id })
          .from(projectMilestones)
          .where(
            and(
              eq(projectMilestones.companyId, principal.companyId),
              eq(projectMilestones.projectId, projectId),
              eq(projectMilestones.id, parsed.linkedMilestoneId),
            ),
          )
          .limit(1);
        if (!ms) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Linked execution milestone not found in project.',
            422,
          );
        }
      }

      const existing = await tx
        .select({ orderIndex: projectPaymentMilestones.orderIndex })
        .from(projectPaymentMilestones)
        .where(
          and(
            eq(projectPaymentMilestones.companyId, principal.companyId),
            eq(projectPaymentMilestones.projectId, projectId),
          ),
        );
      const nextOrder = existing.reduce((m, r) => Math.max(m, r.orderIndex), 0) + 1;

      const splits = deriveContractSplits(
        ctx.originalContractValue ?? ctx.quotationGrandTotal ?? '0.00',
        ctx.nonCashPercentage,
        ctx.cashPercentage,
      );
      const pctStr = parsed.billingPercentage ?? parsed.percentage ?? '0.00';
      const pctDec = new Decimal(pctStr).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const computedAmount = parsed.amount
        ? new Decimal(parsed.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : splits.originalContractValue
            .mul(pctDec)
            .div(100)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const nonCash = parsed.nonCashAmount
        ? new Decimal(parsed.nonCashAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : computedAmount
            .mul(splits.nonCashPercentage)
            .div(100)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const cash = parsed.cashAmount
        ? new Decimal(parsed.cashAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : computedAmount.minus(nonCash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const finalAmount = nonCash.plus(cash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const isReady = parsed.triggerType === 'on_project_start';

      const [created] = await tx
        .insert(projectPaymentMilestones)
        .values({
          companyId: principal.companyId,
          projectId,
          orderIndex: nextOrder,
          rowType: 'base_contract',
          title: parsed.title,
          billingPercentage: pctDec.toFixed(2),
          amount: finalAmount.toFixed(2),
          nonCashAmount: nonCash.toFixed(2),
          cashAmount: cash.toFixed(2),
          triggerType: parsed.triggerType,
          linkedMilestoneId:
            parsed.triggerType === 'on_milestone_complete'
              ? (parsed.linkedMilestoneId ?? null)
              : null,
          requiredGateType:
            parsed.triggerType === 'on_gate_verified' ? (parsed.requiredGateType ?? null) : null,
          needsTriggerRelink: false,
          billingStatus: isReady ? 'ready_for_invoicing' : 'pending',
        })
        .returning();

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'payment_schedule.row_created',
        targetType: 'project_payment_milestone',
        targetId: created!.id,
        requestId,
        metadata: {
          projectId,
          billingPercentage: created!.billingPercentage,
          amount: created!.amount,
        },
      });

      return created!;
    });
  }

  async updateRow(
    principal: AuthenticatedPrincipal,
    projectId: string,
    rowId: string,
    payload: unknown,
    requestId = 'pm-update',
  ) {
    this.assertManagePermission(principal);
    const parsed = updatePaymentMilestoneSchema.parse(payload);

    const access = await assertActiveProjectMemberAccess(
      this.database,
      principal.companyId,
      principal.userId,
      projectId,
      'project.read',
    );
    if (!access) throw new AppError('FORBIDDEN', 'No access to this project.', 403);

    return this.database.transaction(async (tx) => {
      const ctx = await this.getProjectBaselineContext(tx, principal.companyId, projectId);
      assertProjectWritable(ctx.status, 'payment_schedule_manage');

      const [existing] = await tx
        .select()
        .from(projectPaymentMilestones)
        .where(
          and(
            eq(projectPaymentMilestones.companyId, principal.companyId),
            eq(projectPaymentMilestones.projectId, projectId),
            eq(projectPaymentMilestones.id, rowId),
          ),
        )
        .for('update')
        .limit(1);
      if (!existing) throw new NotFoundError('Payment schedule row not found.');
      if (existing.rowVersion !== parsed.expectedVersion) {
        throw new AppError(
          'STALE_VERSION',
          'Payment schedule row modified concurrently. Refresh and retry.',
          409,
        );
      }
      if (
        existing.billingStatus === 'invoiced' ||
        existing.billingStatus === 'credited' ||
        existing.invoiceId !== null
      ) {
        throw new AppError(
          'PAYMENT_MILESTONE_INVOICED',
          'Cannot edit a payment milestone row that has already been invoiced or credited.',
          409,
        );
      }

      const nextTriggerType = parsed.triggerType ?? existing.triggerType;
      const nextLinkedMs =
        nextTriggerType === 'on_milestone_complete'
          ? parsed.linkedMilestoneId !== undefined
            ? parsed.linkedMilestoneId
            : existing.linkedMilestoneId
          : null;
      const nextGateCode =
        nextTriggerType === 'on_gate_verified'
          ? parsed.requiredGateType !== undefined
            ? parsed.requiredGateType
            : existing.requiredGateType
          : null;

      validateTriggerInvariant({
        triggerType: nextTriggerType,
        linkedMilestoneId: nextLinkedMs,
        requiredGateType: nextGateCode,
      });

      if (nextLinkedMs) {
        const [ms] = await tx
          .select({ id: projectMilestones.id })
          .from(projectMilestones)
          .where(
            and(
              eq(projectMilestones.companyId, principal.companyId),
              eq(projectMilestones.projectId, projectId),
              eq(projectMilestones.id, nextLinkedMs),
            ),
          )
          .limit(1);
        if (!ms) {
          throw new AppError(
            'VALIDATION_ERROR',
            'Linked execution milestone not found in project.',
            422,
          );
        }
      }

      const splits = deriveContractSplits(
        ctx.originalContractValue ?? ctx.quotationGrandTotal ?? '0.00',
        ctx.nonCashPercentage,
        ctx.cashPercentage,
      );

      const inputPct = parsed.billingPercentage ?? parsed.percentage;
      const nextPercentage = new Decimal(
        inputPct ?? existing.billingPercentage,
      ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      let nextAmount = new Decimal(existing.amount);
      let nextNonCash = new Decimal(existing.nonCashAmount);
      let nextCash = new Decimal(existing.cashAmount);

      if (parsed.nonCashAmount !== undefined || parsed.cashAmount !== undefined) {
        nextNonCash = new Decimal(parsed.nonCashAmount ?? existing.nonCashAmount).toDecimalPlaces(
          2,
          Decimal.ROUND_HALF_UP,
        );
        nextCash = new Decimal(parsed.cashAmount ?? existing.cashAmount).toDecimalPlaces(
          2,
          Decimal.ROUND_HALF_UP,
        );
        nextAmount = nextNonCash.plus(nextCash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      } else if (parsed.amount !== undefined) {
        nextAmount = new Decimal(parsed.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        nextNonCash = nextAmount
          .mul(splits.nonCashPercentage)
          .div(100)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        nextCash = nextAmount.minus(nextNonCash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      } else if (inputPct !== undefined) {
        nextAmount = splits.originalContractValue
          .mul(nextPercentage)
          .div(100)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        nextNonCash = nextAmount
          .mul(splits.nonCashPercentage)
          .div(100)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        nextCash = nextAmount.minus(nextNonCash).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      }

      const now = new Date();
      let nextBillingStatus = existing.billingStatus;
      if (nextTriggerType === 'on_project_start') {
        nextBillingStatus = 'ready_for_invoicing';
      } else if (parsed.triggerType && parsed.triggerType !== existing.triggerType) {
        nextBillingStatus = 'pending';
      }

      const [updated] = await tx
        .update(projectPaymentMilestones)
        .set({
          title: parsed.title ?? existing.title,
          billingPercentage: nextPercentage.toFixed(2),
          amount: nextAmount.toFixed(2),
          nonCashAmount: nextNonCash.toFixed(2),
          cashAmount: nextCash.toFixed(2),
          triggerType: nextTriggerType,
          linkedMilestoneId: nextLinkedMs,
          requiredGateType: nextGateCode,
          needsTriggerRelink: false,
          billingStatus: nextBillingStatus,
          orderIndex: parsed.orderIndex ?? existing.orderIndex,
          updatedAt: now,
          rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
        })
        .where(eq(projectPaymentMilestones.id, rowId))
        .returning();

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'payment_schedule.row_updated',
        targetType: 'project_payment_milestone',
        targetId: rowId,
        requestId,
        metadata: {
          projectId,
          billingPercentage: updated!.billingPercentage,
          amount: updated!.amount,
        },
      });

      return updated!;
    });
  }

  async deleteRow(
    principal: AuthenticatedPrincipal,
    projectId: string,
    rowId: string,
    requestId = 'pm-delete',
  ) {
    this.assertManagePermission(principal);

    const access = await assertActiveProjectMemberAccess(
      this.database,
      principal.companyId,
      principal.userId,
      projectId,
      'project.read',
    );
    if (!access) throw new AppError('FORBIDDEN', 'No access to this project.', 403);

    return this.database.transaction(async (tx) => {
      const ctx = await this.getProjectBaselineContext(tx, principal.companyId, projectId);
      assertProjectWritable(ctx.status, 'payment_schedule_manage');

      const [existing] = await tx
        .select()
        .from(projectPaymentMilestones)
        .where(
          and(
            eq(projectPaymentMilestones.companyId, principal.companyId),
            eq(projectPaymentMilestones.projectId, projectId),
            eq(projectPaymentMilestones.id, rowId),
          ),
        )
        .for('update')
        .limit(1);
      if (!existing) throw new NotFoundError('Payment schedule row not found.');
      if (
        existing.billingStatus === 'invoiced' ||
        existing.billingStatus === 'credited' ||
        existing.invoiceId !== null
      ) {
        throw new AppError(
          'PAYMENT_MILESTONE_INVOICED',
          'Cannot delete a payment milestone row that has already been invoiced or credited.',
          409,
        );
      }

      await tx.delete(projectPaymentMilestones).where(eq(projectPaymentMilestones.id, rowId));

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'payment_schedule.row_deleted',
        targetType: 'project_payment_milestone',
        targetId: rowId,
        requestId,
        metadata: { projectId, title: existing.title },
      });

      return { deletedId: rowId };
    });
  }

  async normalizeRows(
    principal: AuthenticatedPrincipal,
    projectId: string,
    requestId = 'pm-normalize',
  ) {
    this.assertManagePermission(principal);

    const access = await assertActiveProjectMemberAccess(
      this.database,
      principal.companyId,
      principal.userId,
      projectId,
      'project.read',
    );
    if (!access) throw new AppError('FORBIDDEN', 'No access to this project.', 403);

    await this.database.transaction(async (tx) => {
      const ctx = await this.getProjectBaselineContext(tx, principal.companyId, projectId);
      assertProjectWritable(ctx.status, 'payment_schedule_manage');

      const baseRows = await tx
        .select()
        .from(projectPaymentMilestones)
        .where(
          and(
            eq(projectPaymentMilestones.companyId, principal.companyId),
            eq(projectPaymentMilestones.projectId, projectId),
            eq(projectPaymentMilestones.rowType, 'base_contract'),
          ),
        )
        .orderBy(asc(projectPaymentMilestones.orderIndex))
        .for('update');

      if (baseRows.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'No base payment milestones to normalize.', 422);
      }

      const invoicedRows = baseRows.filter(
        (r) => r.billingStatus === 'invoiced' || r.billingStatus === 'credited' || r.invoiceId !== null,
      );
      const editableRows = baseRows.filter(
        (r) =>
          r.billingStatus !== 'invoiced' && r.billingStatus !== 'credited' && r.invoiceId === null,
      );

      if (editableRows.length === 0) {
        throw new AppError(
          'PAYMENT_MILESTONE_INVOICED',
          'All base payment milestones are already invoiced or credited and cannot be normalized.',
          409,
        );
      }

      const splits = deriveContractSplits(
        ctx.originalContractValue ?? ctx.quotationGrandTotal ?? '0.00',
        ctx.nonCashPercentage,
        ctx.cashPercentage,
      );

      const invoicedPct = invoicedRows.reduce(
        (s, r) => s.plus(r.billingPercentage),
        new Decimal(0),
      );
      const invoicedAmount = invoicedRows.reduce((s, r) => s.plus(r.amount), new Decimal(0));
      const invoicedNonCash = invoicedRows.reduce(
        (s, r) => s.plus(r.nonCashAmount),
        new Decimal(0),
      );

      const remainingPct = new Decimal('100.00')
        .minus(invoicedPct)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (remainingPct.lt(0)) {
        throw new AppError(
          'PAYMENT_SCHEDULE_SUM_INVALID',
          'Already-invoiced percentages exceed 100.00%; cannot normalize.',
          422,
        );
      }

      const editableSum = editableRows.reduce(
        (s, r) => s.plus(r.billingPercentage),
        new Decimal(0),
      );
      let runningPct = new Decimal(0);
      const scaledPcts = editableRows.map((row, idx) => {
        const isLast = idx === editableRows.length - 1;
        if (isLast) {
          return remainingPct.minus(runningPct).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
        }
        const rawPct = editableSum.gt(0)
          ? remainingPct.mul(row.billingPercentage).div(editableSum)
          : remainingPct.div(editableRows.length);
        const rounded = rawPct.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        runningPct = runningPct.plus(rounded);
        return rounded.toFixed(2);
      });

      const remainingContract = Decimal.max(0, splits.originalContractValue.minus(invoicedAmount));
      const remainingNonCash = Decimal.max(0, splits.confirmedNonCashTotal.minus(invoicedNonCash));
      const allocated = allocateAmountsAcrossRows(scaledPcts, remainingContract, remainingNonCash);

      const now = new Date();
      for (let i = 0; i < editableRows.length; i++) {
        const row = editableRows[i]!;
        const alloc = allocated[i]!;
        await tx
          .update(projectPaymentMilestones)
          .set({
            billingPercentage: alloc.billingPercentage,
            amount: alloc.amount,
            nonCashAmount: alloc.nonCashAmount,
            cashAmount: alloc.cashAmount,
            updatedAt: now,
            rowVersion: sql`${projectPaymentMilestones.rowVersion} + 1`,
          })
          .where(eq(projectPaymentMilestones.id, row.id));
      }

      await recordAuditEvent(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'payment_schedule.normalized',
        targetType: 'project',
        targetId: projectId,
        requestId,
        metadata: { normalizedCount: editableRows.length },
      });
    });

    return this.list(principal, projectId);
  }
}

export const paymentScheduleService = new PaymentScheduleService();
