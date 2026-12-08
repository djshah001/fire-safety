import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { projectMembers, warehouses } from '../../infrastructure/database/schema/index.js';
import { administratorScope, isAdministrator } from '../../core/security/administrator.js';
import { hasCompanyPermission } from '../auth/auth.middleware.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';

/**
 * Central store / procurement roles have company-wide store & DC visibility.
 * Site engineers and project managers without store dispatch/warehouse/receipt/MIR-create
 * grants are strictly scoped to projects where they hold a `project_members` row.
 */
export function hasCompanyStoreVisibility(principal: AuthenticatedPrincipal): boolean {
  if (isAdministrator(principal)) return true;
  return (
    hasCompanyPermission(principal, 'inventory.dispatch.execute') ||
    hasCompanyPermission(principal, 'inventory.warehouse.manage') ||
    hasCompanyPermission(principal, 'inventory.receipt.post') ||
    hasCompanyPermission(principal, 'inventory.request.create')
  );
}

/**
 * Company-wide warehouse management/opening-stock scope.
 * Users without warehouse/adjustment/finance-export grants are scoped to warehouses
 * where they are `inChargeUserId` or members of the linked `project_site_store` project.
 */
export function hasCompanyWarehouseManagement(principal: AuthenticatedPrincipal): boolean {
  if (isAdministrator(principal)) return true;
  return (
    hasCompanyPermission(principal, 'inventory.warehouse.manage') ||
    hasCompanyPermission(principal, 'inventory.adjustment.manage') ||
    hasCompanyPermission(principal, 'finance.export.execute')
  );
}

export function storeProjectScopeCondition(
  companyId: string,
  userId: string,
  canSeeAllStore: boolean,
  projectIdColumn: AnyPgColumn,
) {
  if (canSeeAllStore) return sql`true`;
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

export async function resolveAllowedWarehouseIds(
  executor: DatabaseExecutor,
  principal: AuthenticatedPrincipal,
): Promise<string[] | null> {
  if (hasCompanyWarehouseManagement(principal)) return null;

  const memberProjects = await executor
    .select({ projectId: projectMembers.projectId })
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.companyId, principal.companyId),
        eq(projectMembers.userId, principal.userId),
      ),
    );
  const projectIds = memberProjects.map((r) => r.projectId);

  const assignmentConditions = [eq(warehouses.inChargeUserId, principal.userId)];
  if (projectIds.length > 0) {
    assignmentConditions.push(inArray(warehouses.projectId, projectIds));
  }

  const rows = await executor
    .select({ id: warehouses.id })
    .from(warehouses)
    .where(and(eq(warehouses.companyId, principal.companyId), or(...assignmentConditions)!));

  return rows.map((r) => r.id);
}
