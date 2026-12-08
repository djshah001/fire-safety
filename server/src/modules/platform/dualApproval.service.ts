import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { and, desc, eq, gt, lte, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { db, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import { users } from '../../infrastructure/database/schema/identity.js';
import {
  adminOverrideCountersigns,
  companyCommercialSettings,
} from '../../infrastructure/database/schema/platform.js';
import { notifications } from '../../infrastructure/database/schema/shared.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import {
  isCompanyManagementOrAdmin,
  recordAuditEvent,
  resolveManagementAlertRecipients,
} from './auditWriter.js';

const DUAL_APPROVAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function canonicalizeForHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  if (value !== null && typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Decimal) return value.toFixed();
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (record[key] !== undefined) {
        sorted[key] = canonicalizeForHash(record[key]);
      }
    }
    return sorted;
  }
  return value;
}

export function computeDualApprovalPayloadHash(payload: Record<string, unknown>): string {
  const serialized = JSON.stringify(canonicalizeForHash(payload));
  return createHash('sha256').update(serialized).digest('hex');
}

export async function getCompanyDualApprovalThreshold(
  executor: DatabaseExecutor,
  companyId: string,
): Promise<Decimal | null> {
  if (typeof executor.select !== 'function') {
    return new Decimal(activeCompanyProfile.defaults.defaultAdminOverrideDualApprovalThreshold);
  }
  const rows = await executor
    .select({
      threshold: companyCommercialSettings.adminOverrideDualApprovalThreshold,
    })
    .from(companyCommercialSettings)
    .where(eq(companyCommercialSettings.companyId, companyId))
    .limit(1);

  if (rows.length === 0) {
    return new Decimal(activeCompanyProfile.defaults.defaultAdminOverrideDualApprovalThreshold);
  }
  const raw = rows[0]?.threshold;
  if (raw === null || raw === undefined) {
    return null;
  }
  return new Decimal(raw);
}

export type AssertDualApprovalParams = {
  companyId: string;
  initiatorUserId: string;
  entityType: string;
  entityId: string;
  revisionId?: string | null;
  action: string;
  amount?: string | number | Decimal | null;
  currency?: string | null;
  requireUnconditional?: boolean;
  payload: Record<string, unknown>;
  reason?: string | null;
  requestId: string;
  now?: Date;
};

export type AssertDualApprovalResult = {
  required: boolean;
  countersignId: string | null;
  countersignerUserId?: string | null;
};

/**
 * Enforces second-approver countersignature for high-value administrator overrides or sensitive
 * administrator identity mutations. When no matching approved countersign exists, commits a
 * pending countersign record in an independent transaction (so throwing 409 does not roll it back)
 * and throws `409 DUAL_APPROVAL_REQUIRED`.
 */
export async function assertAdminDualApprovalInTx(
  tx: DatabaseExecutor,
  params: AssertDualApprovalParams,
): Promise<AssertDualApprovalResult> {
  const now = params.now ?? new Date();
  let threshold: Decimal | null = null;
  const amountDecimal =
    params.amount !== undefined && params.amount !== null ? new Decimal(params.amount) : null;

  if (!params.requireUnconditional) {
    threshold = await getCompanyDualApprovalThreshold(tx, params.companyId);
    if (threshold === null) {
      return { required: false, countersignId: null };
    }
    const effectiveAmount = amountDecimal ?? new Decimal(0);
    if (effectiveAmount.lt(threshold)) {
      return { required: false, countersignId: null };
    }
  }

  const payloadHash = computeDualApprovalPayloadHash(params.payload);

  const approvedRows = await tx
    .select()
    .from(adminOverrideCountersigns)
    .where(
      and(
        eq(adminOverrideCountersigns.companyId, params.companyId),
        eq(adminOverrideCountersigns.entityType, params.entityType),
        eq(adminOverrideCountersigns.entityId, params.entityId),
        eq(adminOverrideCountersigns.action, params.action),
        eq(adminOverrideCountersigns.initiatorUserId, params.initiatorUserId),
        eq(adminOverrideCountersigns.payloadHash, payloadHash),
        eq(adminOverrideCountersigns.status, 'approved'),
        gt(adminOverrideCountersigns.expiresAt, now),
        ne(adminOverrideCountersigns.countersignerUserId, params.initiatorUserId),
      ),
    )
    .orderBy(desc(adminOverrideCountersigns.decidedAt))
    .limit(1);

  const approved = approvedRows[0];
  if (approved && approved.countersignerUserId) {
    return {
      required: true,
      countersignId: approved.id,
      countersignerUserId: approved.countersignerUserId,
    };
  }

  const initiatorReason =
    params.reason?.trim() && params.reason.trim().length > 0
      ? params.reason.trim()
      : `Administrator override for ${params.action}`;
  const expiresAt = new Date(now.getTime() + DUAL_APPROVAL_TTL_MS);

  const persistPending = async (writeTx: DatabaseExecutor) => {
    await writeTx
      .update(adminOverrideCountersigns)
      .set({
        status: 'expired',
        decisionReason: 'Countersign request expired before approval.',
        decidedAt: now,
      })
      .where(
        and(
          eq(adminOverrideCountersigns.companyId, params.companyId),
          eq(adminOverrideCountersigns.entityType, params.entityType),
          eq(adminOverrideCountersigns.entityId, params.entityId),
          eq(adminOverrideCountersigns.action, params.action),
          eq(adminOverrideCountersigns.status, 'pending'),
          lte(adminOverrideCountersigns.expiresAt, now),
        ),
      );

    const [existingPending] = await writeTx
      .select()
      .from(adminOverrideCountersigns)
      .where(
        and(
          eq(adminOverrideCountersigns.companyId, params.companyId),
          eq(adminOverrideCountersigns.entityType, params.entityType),
          eq(adminOverrideCountersigns.entityId, params.entityId),
          eq(adminOverrideCountersigns.action, params.action),
          eq(adminOverrideCountersigns.status, 'pending'),
        ),
      )
      .limit(1);

    if (
      existingPending &&
      existingPending.initiatorUserId === params.initiatorUserId &&
      existingPending.payloadHash === payloadHash &&
      existingPending.expiresAt > now
    ) {
      const recipients = await resolveManagementAlertRecipients(
        writeTx,
        params.companyId,
        params.initiatorUserId,
        now,
      );
      return {
        countersignId: existingPending.id,
        eligibleCountersignerCount: recipients.length,
      };
    }

    if (existingPending) {
      await writeTx
        .update(adminOverrideCountersigns)
        .set({
          status: 'expired',
          decisionReason: 'Superseded by a newer administrator override request.',
          decidedAt: now,
        })
        .where(eq(adminOverrideCountersigns.id, existingPending.id));
    }

    const [created] = await writeTx
      .insert(adminOverrideCountersigns)
      .values({
        companyId: params.companyId,
        entityType: params.entityType,
        entityId: params.entityId,
        revisionId: params.revisionId ?? null,
        action: params.action,
        amount: amountDecimal ? amountDecimal.toFixed(2) : null,
        currency: params.currency ?? null,
        initiatorUserId: params.initiatorUserId,
        status: 'pending',
        initiatorReason,
        payloadHash,
        createdAt: now,
        expiresAt,
      })
      .returning();

    const recipients = await resolveManagementAlertRecipients(
      writeTx,
      params.companyId,
      params.initiatorUserId,
      now,
    );

    const amountText = amountDecimal
      ? ` (${params.currency ?? 'INR'} ${amountDecimal.toFixed(2)})`
      : '';
    for (const recipient of recipients) {
      await writeTx
        .insert(notifications)
        .values({
          companyId: params.companyId,
          recipientUserId: recipient.userId,
          type: 'security.dual_approval_requested',
          severity: 'warning',
          title: 'Dual-Approval Countersignature Requested',
          message: `An administrator override (${params.action}${amountText}) requires second-approver countersignature.`.slice(
            0,
            500,
          ),
          link: '/approvals?tab=dual-approvals',
          targetType: 'admin_override_countersign',
          targetId: created!.id,
          dedupKey: `dual-approval-req:${created!.id}`.slice(0, 180),
          createdAt: now,
        })
        .onConflictDoNothing();
    }

    await recordAuditEvent(writeTx, {
      companyId: params.companyId,
      actorUserId: params.initiatorUserId,
      action: 'security.dual_approval_requested',
      targetType: 'admin_override_countersign',
      targetId: created!.id,
      requestId: params.requestId,
      metadata: {
        entityType: params.entityType,
        entityId: params.entityId,
        revisionId: params.revisionId ?? null,
        targetAction: params.action,
        amount: amountDecimal ? amountDecimal.toFixed(2) : null,
        threshold: threshold ? threshold.toFixed(2) : null,
        eligibleCountersignerCount: recipients.length,
      },
      occurredAt: now,
    });

    return {
      countersignId: created!.id,
      eligibleCountersignerCount: recipients.length,
    };
  };

  // Persist outside `tx` so throwing 409 below never rolls back the countersign request.
  const pendingResult = await db.transaction(async (createTx) => persistPending(createTx));

  const message =
    pendingResult.eligibleCountersignerCount === 0
      ? 'Second-approver countersignature is required, and no other active company-scoped Management or System Administrator is currently available to countersign.'
      : 'Second-approver countersignature is required before completing this administrator override.';

  throw new AppError('DUAL_APPROVAL_REQUIRED', message, 409, {
    countersignId: pendingResult.countersignId,
    threshold: threshold ? threshold.toFixed(2) : null,
    amount: amountDecimal ? amountDecimal.toFixed(2) : null,
    currency: params.currency ?? null,
    entityType: params.entityType,
    entityId: params.entityId,
    action: params.action,
    eligibleCountersignerCount: pendingResult.eligibleCountersignerCount,
  });
}

async function assertCanReviewDualApprovals(principal: AuthenticatedPrincipal) {
  const allowed =
    isAdministrator(principal) ||
    (await isCompanyManagementOrAdmin(db, principal.companyId, principal.userId));
  if (!allowed) {
    throw new ForbiddenError(
      'Only company-scoped Management or System Administrator users may review dual-approval requests.',
    );
  }
}

export async function listDualApprovals(
  principal: AuthenticatedPrincipal,
  statusFilter: 'pending' | 'approved' | 'rejected' | 'expired' | 'all' = 'pending',
) {
  await assertCanReviewDualApprovals(principal);
  const now = new Date();

  await db
    .update(adminOverrideCountersigns)
    .set({
      status: 'expired',
      decisionReason: 'Countersign request expired before decision.',
      decidedAt: now,
    })
    .where(
      and(
        eq(adminOverrideCountersigns.companyId, principal.companyId),
        eq(adminOverrideCountersigns.status, 'pending'),
        lte(adminOverrideCountersigns.expiresAt, now),
      ),
    );

  const initiatorUser = alias(users, 'initiator_user');
  const countersignerUser = alias(users, 'countersigner_user');

  const conditions = [eq(adminOverrideCountersigns.companyId, principal.companyId)];
  if (statusFilter !== 'all') {
    conditions.push(eq(adminOverrideCountersigns.status, statusFilter));
  }

  const rows = await db
    .select({
      id: adminOverrideCountersigns.id,
      companyId: adminOverrideCountersigns.companyId,
      entityType: adminOverrideCountersigns.entityType,
      entityId: adminOverrideCountersigns.entityId,
      revisionId: adminOverrideCountersigns.revisionId,
      action: adminOverrideCountersigns.action,
      amount: adminOverrideCountersigns.amount,
      currency: adminOverrideCountersigns.currency,
      initiatorUserId: adminOverrideCountersigns.initiatorUserId,
      initiatorName: initiatorUser.name,
      initiatorEmail: initiatorUser.email,
      status: adminOverrideCountersigns.status,
      countersignerUserId: adminOverrideCountersigns.countersignerUserId,
      countersignerName: countersignerUser.name,
      countersignerEmail: countersignerUser.email,
      initiatorReason: adminOverrideCountersigns.initiatorReason,
      decisionReason: adminOverrideCountersigns.decisionReason,
      createdAt: adminOverrideCountersigns.createdAt,
      decidedAt: adminOverrideCountersigns.decidedAt,
      expiresAt: adminOverrideCountersigns.expiresAt,
    })
    .from(adminOverrideCountersigns)
    .leftJoin(initiatorUser, eq(initiatorUser.id, adminOverrideCountersigns.initiatorUserId))
    .leftJoin(countersignerUser, eq(countersignerUser.id, adminOverrideCountersigns.countersignerUserId))
    .where(and(...conditions))
    .orderBy(desc(adminOverrideCountersigns.createdAt));

  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    expiresAt: row.expiresAt.toISOString(),
    canCountersign:
      row.status === 'pending' &&
      row.expiresAt > now &&
      row.initiatorUserId !== principal.userId,
  }));
}

export async function decideDualApproval(
  principal: AuthenticatedPrincipal,
  id: string,
  decision: 'approved' | 'rejected',
  decisionReason: string,
  requestId: string,
) {
  await assertCanReviewDualApprovals(principal);
  const cleanReason = decisionReason.trim();
  if (cleanReason.length < 3) {
    throw new AppError('VALIDATION_ERROR', 'Provide a countersign decision reason (min 3 chars).', 422);
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(adminOverrideCountersigns)
      .where(
        and(
          eq(adminOverrideCountersigns.companyId, principal.companyId),
          eq(adminOverrideCountersigns.id, id),
        ),
      )
      .for('update');

    if (!existing) {
      throw new NotFoundError('Dual-approval countersign request not found.');
    }
    if (existing.initiatorUserId === principal.userId) {
      throw new ForbiddenError(
        'You cannot countersign your own administrator override request.',
      );
    }

    const now = new Date();
    if (existing.status !== 'pending') {
      throw new ConflictError(
        `This countersign request has already been finalized (${existing.status}).`,
      );
    }
    if (existing.expiresAt <= now) {
      await tx
        .update(adminOverrideCountersigns)
        .set({
          status: 'expired',
          decisionReason: 'Countersign request expired before decision.',
          decidedAt: now,
        })
        .where(eq(adminOverrideCountersigns.id, existing.id));
      throw new ConflictError('Dual-approval request has expired. Initiate a fresh request.');
    }

    const [updated] = await tx
      .update(adminOverrideCountersigns)
      .set({
        status: decision,
        countersignerUserId: principal.userId,
        decisionReason: cleanReason,
        decidedAt: now,
      })
      .where(
        and(
          eq(adminOverrideCountersigns.id, existing.id),
          eq(adminOverrideCountersigns.status, 'pending'),
        ),
      )
      .returning();

    if (!updated) {
      throw new ConflictError('Dual-approval request changed concurrently.');
    }

    await tx
      .insert(notifications)
      .values({
        companyId: principal.companyId,
        recipientUserId: existing.initiatorUserId,
        type: `security.dual_approval_${decision}`,
        severity: decision === 'approved' ? 'success' : 'warning',
        title:
          decision === 'approved'
            ? 'Dual-Approval Countersigned'
            : 'Dual-Approval Request Rejected',
        message: `Your override request (${existing.action}) was ${decision} by a second approver.`.slice(
          0,
          500,
        ),
        link: '/approvals?tab=dual-approvals',
        targetType: 'admin_override_countersign',
        targetId: updated.id,
        dedupKey: `dual-approval-dec:${updated.id}`.slice(0, 180),
        createdAt: now,
      })
      .onConflictDoNothing();

    await recordAuditEvent(tx, {
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: `security.dual_approval_${decision}`,
      targetType: 'admin_override_countersign',
      targetId: updated.id,
      requestId,
      metadata: {
        entityType: existing.entityType,
        entityId: existing.entityId,
        revisionId: existing.revisionId,
        targetAction: existing.action,
        initiatorUserId: existing.initiatorUserId,
        decisionReason: cleanReason,
      },
      occurredAt: now,
    });

    return updated;
  });
}
