import { and, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { AppError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { isCompanyManagementOrAdmin } from '../platform/auditWriter.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  projectReviewDelegates,
  projects,
  rolePermissions,
  roles,
  scopedGrants,
  userRoleAssignments,
  users,
} from '../../infrastructure/database/schema/index.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';

export const DELEGATABLE_REVIEW_PERMISSIONS = [
  'project.task.manage',
  'project.daily_report.review',
  'project.delay.review',
  'project.expense.review',
  'project.quality.review',
  'project.variation.review',
  'project.variation.approve',
] as const;

export type DelegatableReviewPermission = (typeof DELEGATABLE_REVIEW_PERMISSIONS)[number];

export type ActiveDelegationMatch = {
  delegationId: string;
  delegatorUserId: string;
  delegateUserId: string;
  permissionCode: string;
  projectId: string | null;
};

const MAX_DELEGATION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function assertManagementOrAdmin(principal: AuthenticatedPrincipal, dbMgmt = false): void {
  if (principal.mustChangePassword) {
    throw new ForbiddenError('Change the temporary password before using this feature.');
  }
  if (
    isAdministrator(principal) ||
    dbMgmt ||
    principal.grants.some(
      (g) => g.permissionCode === 'project.closure.exception' || g.permissionCode === 'project.status.manage',
    )
  ) {
    return;
  }
  throw new ForbiddenError('Only Management or System Admin can manage review delegations.');
}

async function userHoldsActivePermission(
  executor: DatabaseExecutor,
  companyId: string,
  userId: string,
  permissionCode: string,
  now: Date,
): Promise<{ userActive: boolean; userName: string; hasPermission: boolean }> {
  const [userRow] = await executor
    .select({ id: users.id, name: users.name, status: users.status })
    .from(users)
    .where(and(eq(users.companyId, companyId), eq(users.id, userId)))
    .limit(1);

  if (!userRow || userRow.status !== 'active') {
    return { userActive: false, userName: userRow?.name ?? '', hasPermission: false };
  }

  const [roleGrant] = await executor
    .select({ roleId: roles.id, roleCode: roles.code })
    .from(userRoleAssignments)
    .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
    .leftJoin(
      rolePermissions,
      and(
        eq(rolePermissions.roleId, roles.id),
        eq(rolePermissions.permissionCode, permissionCode),
      ),
    )
    .where(
      and(
        eq(userRoleAssignments.companyId, companyId),
        eq(userRoleAssignments.userId, userId),
        eq(roles.companyId, companyId),
        eq(roles.isActive, true),
        lte(userRoleAssignments.validFrom, now),
        or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
        or(eq(roles.code, 'system_admin'), eq(rolePermissions.permissionCode, permissionCode)),
      ),
    )
    .limit(1);

  if (roleGrant) {
    return { userActive: true, userName: userRow.name, hasPermission: true };
  }

  const [directGrant] = await executor
    .select({ id: scopedGrants.id })
    .from(scopedGrants)
    .where(
      and(
        eq(scopedGrants.companyId, companyId),
        eq(scopedGrants.userId, userId),
        eq(scopedGrants.permissionCode, permissionCode),
        lte(scopedGrants.validFrom, now),
        or(isNull(scopedGrants.validUntil), gt(scopedGrants.validUntil, now)),
      ),
    )
    .limit(1);

  return { userActive: true, userName: userRow.name, hasPermission: Boolean(directGrant) };
}

/**
 * Resolves an active, non-expired review delegation in the DB for a given reviewer + permission.
 * Enforces `delegate_user_id !== submitter_user_id` strictly when a submitter is specified.
 */
export async function resolveActiveDelegationInTx(
  executor: DatabaseExecutor | undefined,
  params: {
    companyId: string;
    projectId: string;
    actorUserId: string;
    permissionCode: DelegatableReviewPermission;
    submitterUserId?: string | null;
    now?: Date;
  },
): Promise<ActiveDelegationMatch | null> {
  if (params.submitterUserId && params.actorUserId === params.submitterUserId) {
    throw new ForbiddenError(
      'You cannot review or approve your own submission, even as a delegated reviewer.',
    );
  }
  if (!executor || typeof executor.select !== 'function') {
    return null;
  }

  const now = params.now ?? new Date();
  const rows = await executor
    .select({
      delegationId: projectReviewDelegates.id,
      delegatorUserId: projectReviewDelegates.delegatorUserId,
      delegateUserId: projectReviewDelegates.delegateUserId,
      permissionCode: projectReviewDelegates.permissionCode,
      projectId: projectReviewDelegates.projectId,
    })
    .from(projectReviewDelegates)
    .where(
      and(
        eq(projectReviewDelegates.companyId, params.companyId),
        eq(projectReviewDelegates.delegateUserId, params.actorUserId),
        eq(projectReviewDelegates.permissionCode, params.permissionCode),
        eq(projectReviewDelegates.isActive, true),
        lte(projectReviewDelegates.validFrom, now),
        gt(projectReviewDelegates.validTo, now),
        or(
          isNull(projectReviewDelegates.projectId),
          eq(projectReviewDelegates.projectId, params.projectId),
        ),
      ),
    )
    .orderBy(desc(projectReviewDelegates.projectId), desc(projectReviewDelegates.createdAt))
    .limit(1);

  return rows[0] ?? null;
}

export class ReviewDelegationService {
  constructor(private readonly database: Database = db) {}

  async list(
    principal: AuthenticatedPrincipal,
    query: { projectId?: string; includeInactive?: boolean },
  ) {
    assertManagementOrAdmin(
      principal,
      await isCompanyManagementOrAdmin(this.database as DatabaseExecutor, principal.companyId, principal.userId),
    );
    const conditions = [eq(projectReviewDelegates.companyId, principal.companyId)];
    if (query.projectId) {
      conditions.push(
        or(
          isNull(projectReviewDelegates.projectId),
          eq(projectReviewDelegates.projectId, query.projectId),
        )!,
      );
    }
    if (!query.includeInactive) {
      conditions.push(eq(projectReviewDelegates.isActive, true));
    }

    const rows = await this.database
      .select({
        id: projectReviewDelegates.id,
        companyId: projectReviewDelegates.companyId,
        projectId: projectReviewDelegates.projectId,
        delegatorUserId: projectReviewDelegates.delegatorUserId,
        delegateUserId: projectReviewDelegates.delegateUserId,
        permissionCode: projectReviewDelegates.permissionCode,
        validFrom: projectReviewDelegates.validFrom,
        validTo: projectReviewDelegates.validTo,
        reason: projectReviewDelegates.reason,
        isActive: projectReviewDelegates.isActive,
        createdByUserId: projectReviewDelegates.createdByUserId,
        revokedByUserId: projectReviewDelegates.revokedByUserId,
        revokedAt: projectReviewDelegates.revokedAt,
        createdAt: projectReviewDelegates.createdAt,
      })
      .from(projectReviewDelegates)
      .where(and(...conditions))
      .orderBy(desc(projectReviewDelegates.createdAt));

    const userIds = [
      ...new Set(rows.flatMap((row) => [row.delegatorUserId, row.delegateUserId])),
    ];
    const userMap = new Map<string, { id: string; name: string; email: string }>();
    if (userIds.length > 0) {
      const userRows = await this.database
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(eq(users.companyId, principal.companyId));
      for (const u of userRows) {
        userMap.set(u.id, u);
      }
    }

    return rows.map((row) => ({
      ...row,
      delegatorName: userMap.get(row.delegatorUserId)?.name ?? null,
      delegateName: userMap.get(row.delegateUserId)?.name ?? null,
    }));
  }

  async create(
    principal: AuthenticatedPrincipal,
    input: {
      projectId?: string | null;
      delegatorUserId: string;
      delegateUserId: string;
      permissionCode: DelegatableReviewPermission;
      validFrom: Date;
      validTo: Date;
      reason?: string;
    },
    requestId: string,
  ) {
    assertManagementOrAdmin(
      principal,
      await isCompanyManagementOrAdmin(this.database as DatabaseExecutor, principal.companyId, principal.userId),
    );
    if (input.delegatorUserId === input.delegateUserId) {
      throw new AppError(
        'CANNOT_DELEGATE_TO_SELF',
        'Delegator and delegate must be two different users.',
        422,
      );
    }
    const windowMs = input.validTo.getTime() - input.validFrom.getTime();
    if (windowMs <= 0 || windowMs > MAX_DELEGATION_WINDOW_MS) {
      throw new AppError(
        'INVALID_DELEGATION_WINDOW',
        'Delegation validity window must be positive and at most 30 days.',
        422,
      );
    }

    const now = new Date();
    return this.database.transaction(async (tx) => {
      if (input.projectId) {
        const [projectRow] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.companyId, principal.companyId),
              eq(projects.id, input.projectId),
            ),
          )
          .limit(1);
        if (!projectRow) {
          throw new NotFoundError('Project not found.');
        }
      }

      const [delegatorStatus, delegateStatus] = await Promise.all([
        userHoldsActivePermission(
          tx,
          principal.companyId,
          input.delegatorUserId,
          input.permissionCode,
          now,
        ),
        userHoldsActivePermission(
          tx,
          principal.companyId,
          input.delegateUserId,
          input.permissionCode,
          now,
        ),
      ]);

      if (!delegatorStatus.userActive) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Selected delegator is not an active user in this company.',
          422,
        );
      }
      if (!delegateStatus.userActive) {
        throw new AppError(
          'VALIDATION_ERROR',
          'Selected delegate is not an active user in this company.',
          422,
        );
      }
      if (!delegateStatus.hasPermission) {
        throw new AppError(
          'DELEGATE_MISSING_PERMISSION',
          `Selected delegate user "${delegateStatus.userName}" must already hold "${input.permissionCode}" in their role.`,
          422,
        );
      }

      const [created] = await tx
        .insert(projectReviewDelegates)
        .values({
          companyId: principal.companyId,
          projectId: input.projectId ?? null,
          delegatorUserId: input.delegatorUserId,
          delegateUserId: input.delegateUserId,
          permissionCode: input.permissionCode,
          validFrom: input.validFrom,
          validTo: input.validTo,
          reason: input.reason?.trim() || null,
          isActive: true,
          createdByUserId: principal.userId,
        })
        .returning();

      await createNotificationRepository(tx).createMany([
        {
          companyId: principal.companyId,
          recipientUserId: input.delegateUserId,
          type: 'project.review_delegated',
          severity: 'info',
          title: 'Review authority delegated to you',
          message: `${delegatorStatus.userName} review authority (${input.permissionCode}) delegated to you until ${input.validTo.toISOString().slice(0, 10)}.`,
          link: input.projectId ? `/projects/${input.projectId}` : '/projects',
          targetType: 'project_review_delegate',
          targetId: created!.id,
          dedupKey: `review-delegate-created:${created!.id}`,
        },
      ]);

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.review_delegate.created',
        targetType: 'project_review_delegate',
        targetId: created!.id,
        requestId,
        metadata: {
          projectId: input.projectId ?? null,
          delegatorUserId: input.delegatorUserId,
          delegateUserId: input.delegateUserId,
          permissionCode: input.permissionCode,
          validFrom: input.validFrom.toISOString(),
          validTo: input.validTo.toISOString(),
        },
      });

      return created!;
    });
  }

  async revoke(principal: AuthenticatedPrincipal, delegationId: string, requestId: string) {
    assertManagementOrAdmin(
      principal,
      await isCompanyManagementOrAdmin(this.database as DatabaseExecutor, principal.companyId, principal.userId),
    );
    return this.database.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(projectReviewDelegates)
        .where(
          and(
            eq(projectReviewDelegates.companyId, principal.companyId),
            eq(projectReviewDelegates.id, delegationId),
          ),
        )
        .limit(1);
      if (!existing) {
        throw new NotFoundError('Review delegation record not found.');
      }
      if (!existing.isActive) {
        return existing;
      }

      const now = new Date();
      const [updated] = await tx
        .update(projectReviewDelegates)
        .set({
          isActive: false,
          revokedByUserId: principal.userId,
          revokedAt: now,
          updatedAt: now,
        })
        .where(eq(projectReviewDelegates.id, delegationId))
        .returning();

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'project.review_delegate.revoked',
        targetType: 'project_review_delegate',
        targetId: delegationId,
        requestId,
        metadata: {
          projectId: existing.projectId,
          delegatorUserId: existing.delegatorUserId,
          delegateUserId: existing.delegateUserId,
          permissionCode: existing.permissionCode,
        },
      });

      return updated!;
    });
  }
}

export const reviewDelegationService = new ReviewDelegationService();
