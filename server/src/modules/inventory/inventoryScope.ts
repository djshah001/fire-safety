import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { ForbiddenError } from '../../core/errors/appError.js';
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
    or (
      exists (
        select 1 from users u
        where u.id = ${userId} and u.company_id = ${companyId} and u.status = 'active'
      )
      and exists (
        select 1 from project_members pm
        where pm.company_id = ${companyId}
          and pm.project_id = ${projectIdColumn}
          and pm.user_id = ${userId}
      )
      and (
        exists (
          select 1 from user_role_assignments ura
          join roles r on r.id = ura.role_id
          join role_permissions rp on rp.role_id = r.id
          where ura.company_id = ${companyId}
            and ura.user_id = ${userId}
            and r.company_id = ${companyId}
            and r.is_active = true
            and ura.valid_from <= now()
            and (ura.valid_until is null or ura.valid_until > now())
            and rp.permission_code in ('project.read', 'inventory.pod.verify', 'inventory.stock.read', 'inventory.site_return.create')
        )
        or exists (
          select 1 from scoped_grants sg
          where sg.company_id = ${companyId}
            and sg.user_id = ${userId}
            and sg.permission_code in ('project.read', 'inventory.pod.verify', 'inventory.stock.read', 'inventory.site_return.create')
            and sg.valid_from <= now()
            and (sg.valid_until is null or sg.valid_until > now())
        )
      )
    )
  )`;
}

export async function assertStoreProjectAccess(
  executor: DatabaseExecutor,
  principal: AuthenticatedPrincipal,
  projectId: string,
): Promise<void> {
  if (hasCompanyStoreVisibility(principal)) return;
  const [member] = await executor
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.companyId, principal.companyId),
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, principal.userId),
        sql`exists (select 1 from users u where u.id = ${principal.userId} and u.company_id = ${principal.companyId} and u.status = 'active')`,
        sql`(
          exists (
            select 1 from user_role_assignments ura
            join roles r on r.id = ura.role_id
            join role_permissions rp on rp.role_id = r.id
            where ura.company_id = ${principal.companyId}
              and ura.user_id = ${principal.userId}
              and r.company_id = ${principal.companyId}
              and r.is_active = true
              and ura.valid_from <= now()
              and (ura.valid_until is null or ura.valid_until > now())
              and rp.permission_code in ('project.read', 'inventory.pod.verify', 'inventory.stock.read', 'inventory.site_return.create')
          )
          or exists (
            select 1 from scoped_grants sg
            where sg.company_id = ${principal.companyId}
              and sg.user_id = ${principal.userId}
              and sg.permission_code in ('project.read', 'inventory.pod.verify', 'inventory.stock.read', 'inventory.site_return.create')
              and sg.valid_from <= now()
              and (sg.valid_until is null or sg.valid_until > now())
          )
        )`,
      ),
    )
    .limit(1);
  if (!member) {
    throw new ForbiddenError(
      'Forbidden: you do not have active assigned project access for this project.',
    );
  }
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
