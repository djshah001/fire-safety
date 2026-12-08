import { AppError, ForbiddenError } from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { hasCompanyPermission, hasPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { AmcRepository, type TxOrDb } from './amc.repository.js';

export function assertAmcPermission(
  principal: AuthenticatedPrincipal,
  permission: string,
) {
  if (principal.mustChangePassword) {
    throw new ForbiddenError(
      'Change the temporary password before using this feature.',
    );
  }
  if (
    hasPermission(principal, 'system.access.all') ||
    hasPermission(principal, permission)
  ) {
    return;
  }
  throw new ForbiddenError(
    `Forbidden: missing required permission ${permission}`,
  );
}

/**
 * Managers, management, system administrators, and accountants have company-wide AMC visibility.
 * Field technicians (`site_engineer`) are scoped to contracts where they are assignedManagerUserId,
 * defaultTechnicianUserId, creator, or hold an assigned visit/ticket.
 */
export function hasCompanyAmcVisibility(
  principal: AuthenticatedPrincipal,
): boolean {
  if (isAdministrator(principal)) return true;
  return (
    hasCompanyPermission(principal, 'amc.contract.manage') ||
    hasCompanyPermission(principal, 'amc.visit.verify') ||
    hasCompanyPermission(principal, 'finance.invoice.manage') ||
    hasCompanyPermission(principal, 'finance.invoice.approve')
  );
}

export async function resolveAllowedAmcContractIds(
  principal: AuthenticatedPrincipal,
  repo: AmcRepository = new AmcRepository(),
  executor?: TxOrDb,
): Promise<string[] | null> {
  if (hasCompanyAmcVisibility(principal)) return null;
  return repo.listAllowedContractIds(principal.companyId, principal.userId, executor);
}

export async function assertAmcContractScope(
  repo: AmcRepository,
  principal: AuthenticatedPrincipal,
  contractId: string,
  executor?: TxOrDb,
) {
  if (hasCompanyAmcVisibility(principal)) return;
  const hasAccess = await repo.checkUserContractAccess(
    principal.companyId,
    principal.userId,
    contractId,
    executor,
  );
  if (!hasAccess) {
    throw new ForbiddenError(
      'Forbidden: you do not have assigned scope for this AMC contract.',
    );
  }
}

export function assertNonSelfAmcAction(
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
    `Forbidden: non-administrators cannot ${actionLabel} their own completed work.`,
    403,
  );
}
