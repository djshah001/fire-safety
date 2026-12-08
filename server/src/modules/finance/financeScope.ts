import { sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { AppError, ForbiddenError } from '../../core/errors/appError.js';
import { administratorScope, isAdministrator } from '../../core/security/administrator.js';
import { hasCompanyPermission, hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import type { FinanceRepository, TxOrDb } from './finance.repository.js';

export function assertFinancePermission(principal: AuthenticatedPrincipal, permission: string) {
  if (principal.mustChangePassword) {
    throw new ForbiddenError('Change the temporary password before using this feature.');
  }
  if (hasPermission(principal, 'system.access.all') || hasPermission(principal, permission)) {
    return;
  }
  throw new ForbiddenError(`Forbidden: missing required permission ${permission}`);
}

/**
 * Accountant, management, and system_admin hold company-wide finance permissions.
 * Project managers hold read-only finance permissions without manage/approve/export/closure
 * and are scoped strictly to their assigned project_members rows.
 */
export function hasCompanyFinanceVisibility(principal: AuthenticatedPrincipal): boolean {
  if (isAdministrator(principal)) return true;
  return (
    hasCompanyPermission(principal, 'finance.invoice.manage') ||
    hasCompanyPermission(principal, 'finance.invoice.approve') ||
    hasCompanyPermission(principal, 'finance.receipt.manage') ||
    hasCompanyPermission(principal, 'finance.receipt.verify') ||
    hasCompanyPermission(principal, 'finance.vendor_bill.manage') ||
    hasCompanyPermission(principal, 'finance.vendor_bill.approve') ||
    hasCompanyPermission(principal, 'finance.export.execute') ||
    hasCompanyPermission(principal, 'project.closure.execute')
  );
}

export async function assertFinanceProjectScope(
  repo: FinanceRepository,
  principal: AuthenticatedPrincipal,
  projectId: string | null | undefined,
  executor?: TxOrDb,
) {
  if (hasCompanyFinanceVisibility(principal)) return;
  if (!projectId) {
    throw new ForbiddenError('Forbidden: you do not have assigned finance scope for this record.');
  }
  const isMember = await repo.checkProjectMembership(
    principal.companyId,
    principal.userId,
    projectId,
    executor,
  );
  if (!isMember) {
    throw new ForbiddenError('Forbidden: you do not have assigned finance scope for this project.');
  }
}

export async function resolveAllowedProjectIds(
  repo: FinanceRepository,
  principal: AuthenticatedPrincipal,
  executor?: TxOrDb,
): Promise<string[] | null> {
  if (hasCompanyFinanceVisibility(principal)) return null;
  return repo.listMemberProjectIds(principal.companyId, principal.userId, executor);
}

export function financeProjectScopeCondition(
  companyId: string,
  userId: string,
  hasCompanyVisibility: boolean,
  projectIdColumn: AnyPgColumn,
) {
  if (hasCompanyVisibility) return sql`true`;
  return sql`(
    ${administratorScope(companyId, userId)}
    or exists (
      select 1 from project_members pm
      where pm.company_id = ${companyId}
        and pm.project_id = ${projectIdColumn}
        and pm.user_id = ${userId}
    )
  )`;
}

export function assertNonSelfApproval(
  principal: AuthenticatedPrincipal,
  authorUserId: string,
  actionLabel: string,
): { administratorOverride: boolean } {
  if (authorUserId !== principal.userId) {
    return { administratorOverride: false };
  }
  if (isAdministrator(principal)) {
    return { administratorOverride: true };
  }
  throw new AppError(
    'SELF_APPROVAL_FORBIDDEN',
    `Forbidden: non-administrators cannot ${actionLabel} their own financial record.`,
    403,
  );
}
