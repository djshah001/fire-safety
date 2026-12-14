import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { logger } from '../../core/logger/logger.js';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { roles, userRoleAssignments } from '../../infrastructure/database/schema/authorization.js';
import { users } from '../../infrastructure/database/schema/identity.js';
import { companyCommercialSettings } from '../../infrastructure/database/schema/platform.js';
import { auditEvents, notifications, outboxJobs } from '../../infrastructure/database/schema/shared.js';
import { getEffectiveLeaveUserIdSetOnDate } from '../hr/effectiveLeave.js';
import { getBusinessDayString } from './platform.businessDays.js';

export type AuditEventInput = typeof auditEvents.$inferInsert;

export type ManagementAlertRecipient = {
  userId: string;
  name: string;
  email: string;
};

function supportsJoinCapableSelect(executor: DatabaseExecutor): boolean {
  if (typeof executor.select !== 'function') return false;
  try {
    const query = executor.select({ id: users.id }).from(users) as unknown as {
      innerJoin?: unknown;
    };
    return typeof query?.innerJoin === 'function';
  } catch {
    return false;
  }
}

/**
 * Resolves active, non-disabled, non-on-leave company-scoped management / system_admin
 * (plus eligible configured default supervisor) users for security/governance notifications.
 */
export async function resolveManagementAlertRecipients(
  executor: DatabaseExecutor,
  companyId: string,
  excludeUserId?: string | null,
  now: Date = new Date(),
): Promise<ManagementAlertRecipient[]> {
  if (!supportsJoinCapableSelect(executor)) {
    return [];
  }

  const dayStr = getBusinessDayString(now);

  const [[settingsRow], assignmentRows] = await Promise.all([
    executor
      .select({ defaultSupervisorUserId: companyCommercialSettings.defaultSupervisorUserId })
      .from(companyCommercialSettings)
      .where(eq(companyCommercialSettings.companyId, companyId))
      .limit(1),
    executor
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        isOnLeave: users.isOnLeave,
        leaveStartDate: users.leaveStartDate,
        leaveEndDate: users.leaveEndDate,
        roleCode: roles.code,
      })
      .from(users)
      .innerJoin(
        userRoleAssignments,
        and(
          eq(userRoleAssignments.userId, users.id),
          eq(userRoleAssignments.companyId, companyId),
        ),
      )
      .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
      .where(
        and(
          eq(users.companyId, companyId),
          eq(users.status, 'active'),
          isNull(users.disabledAt),
          eq(roles.companyId, companyId),
          eq(roles.isActive, true),
          isNull(userRoleAssignments.branchId),
          or(isNull(userRoleAssignments.validFrom), lte(userRoleAssignments.validFrom, now)),
          or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
        ),
      ),
  ]);

  const usersById = new Map<string, ManagementAlertRecipient>();
  const companyRoleEligible = new Set<string>();
  const mgmtOrAdminEligible = new Set<string>();

  const onLeaveUserIds = await getEffectiveLeaveUserIdSetOnDate(
    executor,
    companyId,
    assignmentRows.map((row) => ({
      id: row.userId,
      isOnLeave: row.isOnLeave,
      leaveStartDate: row.leaveStartDate,
      leaveEndDate: row.leaveEndDate,
    })),
    dayStr,
  );

  for (const row of assignmentRows) {
    if (excludeUserId && row.userId === excludeUserId) {
      continue;
    }
    if (onLeaveUserIds.has(row.userId)) {
      continue;
    }

    usersById.set(row.userId, {
      userId: row.userId,
      name: row.name,
      email: row.email,
    });
    companyRoleEligible.add(row.userId);
    if (row.roleCode === 'management' || row.roleCode === 'system_admin') {
      mgmtOrAdminEligible.add(row.userId);
    }
  }

  const orderedIds: string[] = [];
  const seen = new Set<string>();

  if (
    settingsRow?.defaultSupervisorUserId &&
    companyRoleEligible.has(settingsRow.defaultSupervisorUserId)
  ) {
    seen.add(settingsRow.defaultSupervisorUserId);
    orderedIds.push(settingsRow.defaultSupervisorUserId);
  }

  for (const uid of [...mgmtOrAdminEligible].sort()) {
    if (!seen.has(uid)) {
      seen.add(uid);
      orderedIds.push(uid);
    }
  }

  return orderedIds
    .map((id) => usersById.get(id))
    .filter((entry): entry is ManagementAlertRecipient => entry !== undefined);
}

/**
 * Checks whether `userId` holds an active company-scoped `management` or `system_admin`
 * role assignment valid at `now`.
 */
export async function isCompanyManagementOrAdmin(
  executor: DatabaseExecutor,
  companyId: string,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!supportsJoinCapableSelect(executor)) {
    return false;
  }

  const rows = await executor
    .select({ userId: users.id })
    .from(users)
    .innerJoin(
      userRoleAssignments,
      and(
        eq(userRoleAssignments.userId, users.id),
        eq(userRoleAssignments.companyId, companyId),
      ),
    )
    .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
    .where(
      and(
        eq(users.id, userId),
        eq(users.companyId, companyId),
        eq(users.status, 'active'),
        isNull(users.disabledAt),
        eq(roles.companyId, companyId),
        eq(roles.isActive, true),
        isNull(userRoleAssignments.branchId),
        or(eq(roles.code, 'management'), eq(roles.code, 'system_admin')),
        or(isNull(userRoleAssignments.validFrom), lte(userRoleAssignments.validFrom, now)),
        or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
      ),
    )
    .limit(1);

  return rows.length > 0;
}

/**
 * Central append-only audit event writer. Every production audit insert goes through here
 * so `administratorOverride: true` actions automatically trigger real-time management alerts
 * (in-app + outbox email + SECURITY_ALERT_EMAIL fallback) and emit `security.admin_override_unmonitored`
 * when zero non-actor management/supervisor recipients exist.
 */
export async function recordAuditEvent(
  executor: DatabaseExecutor,
  input: AuditEventInput,
): Promise<string | null> {
  const insertQuery = executor.insert(auditEvents).values(input) as unknown as {
    returning?: (fields: { id: typeof auditEvents.id }) => Promise<Array<{ id: string }>>;
  } & Promise<unknown>;

  let auditEventId: string | null = null;
  if (typeof insertQuery?.returning === 'function') {
    const [inserted] = await insertQuery.returning({ id: auditEvents.id });
    auditEventId = inserted?.id ?? null;
  } else {
    await insertQuery;
  }

  const metadata = (input.metadata ?? {}) as Record<string, unknown>;
  if (metadata.administratorOverride !== true) {
    return auditEventId;
  }

  if (!supportsJoinCapableSelect(executor)) {
    return auditEventId;
  }

  const now = input.occurredAt instanceof Date ? input.occurredAt : new Date();
  const recipients = await resolveManagementAlertRecipients(
    executor,
    input.companyId,
    input.actorUserId ?? null,
    now,
  );

  const fallbackEmail = env.SECURITY_ALERT_EMAIL?.trim() || null;
  const emailRecipients = Array.from(
    new Set(
      [
        ...recipients.map((r) => r.email.trim()).filter((e) => e.length > 0),
        ...(fallbackEmail ? [fallbackEmail] : []),
      ],
    ),
  );

  let actorName = 'System Administrator';
  if (input.actorUserId) {
    const [actorRow] = await executor
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.id, input.actorUserId), eq(users.companyId, input.companyId)))
      .limit(1);
    if (actorRow?.name) {
      actorName = actorRow.email ? `${actorRow.name} (${actorRow.email})` : actorRow.name;
    }
  }

  const rawDedupKey = `admin-override:${auditEventId ?? `${input.action}:${input.targetId ?? 'none'}:${input.requestId}`}`;
  const notificationDedupKey = rawDedupKey.slice(0, 180);
  const outboxDedupKey = rawDedupKey.slice(0, 200);
  const messageText = `${actorName} executed an administrator override (${input.action} on ${input.targetType}).`.slice(
    0,
    500,
  );

  for (const recipient of recipients) {
    await executor
      .insert(notifications)
      .values({
        companyId: input.companyId,
        recipientUserId: recipient.userId,
        type: 'security.admin_override_alert',
        severity: 'warning',
        title: 'Administrator Override Recorded',
        message: messageText,
        link: '/admin/audit-logs?administratorOverride=true',
        targetType: input.targetId ? input.targetType : null,
        targetId: input.targetId ?? null,
        dedupKey: notificationDedupKey,
        createdAt: now,
      })
      .onConflictDoNothing();
  }

  if (emailRecipients.length > 0) {
    await executor
      .insert(outboxJobs)
      .values({
        companyId: input.companyId,
        type: 'platform.admin_override_alert',
        payloadVersion: 1,
        dedupKey: outboxDedupKey,
        payload: {
          companyId: input.companyId,
          auditEventId,
          actorUserId: input.actorUserId ?? null,
          actorName,
          action: input.action,
          targetType: input.targetType,
          targetId: input.targetId ?? null,
          requestId: input.requestId,
          occurredAt: now.toISOString(),
          recipients: emailRecipients,
          metadata,
        },
        dueAt: now,
      })
      .onConflictDoNothing();
  }

  if (recipients.length === 0 && !fallbackEmail) {
    logger.warn(
      {
        companyId: input.companyId,
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        auditEventId,
      },
      'Administrator override occurred with zero active non-actor management/supervisor recipients and no SECURITY_ALERT_EMAIL',
    );
    await executor.insert(auditEvents).values({
      companyId: input.companyId,
      actorUserId: input.actorUserId ?? null,
      action: 'security.admin_override_unmonitored',
      targetType: input.targetId ? input.targetType : 'company',
      targetId: input.targetId ?? input.companyId,
      requestId: input.requestId,
      metadata: {
        sourceAction: input.action,
        sourceTargetType: input.targetType,
        sourceAuditEventId: auditEventId,
      },
      occurredAt: now,
    });
  }

  return auditEventId;
}
