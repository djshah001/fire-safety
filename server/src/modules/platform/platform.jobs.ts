import { and, eq, gt, gte, inArray, isNull, lte, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { isModuleEnabled } from '../../core/http/moduleGate.js';
import { logger } from '../../core/logger/logger.js';
import { db } from '../../infrastructure/database/db.js';
import { amcContracts, amcVisits } from '../../infrastructure/database/schema/amc.js';
import {
  hrAttendanceRegularizations,
  hrEmployeeAdvances,
  hrEmployees,
  hrLeaveRequests,
  hrPayrollRuns,
} from '../../infrastructure/database/schema/hr.js';
import {
  roles,
  rolePermissions,
  scopedGrants,
  userRoleAssignments,
} from '../../infrastructure/database/schema/authorization.js';
import {
  boqRevisionContributors,
  boqRevisions,
  designJobs,
  designPackageRevisions,
  quotationRevisionContributors,
  quotationRevisions,
  quotations,
} from '../../infrastructure/database/schema/engineering.js';
import {
  dailyProgressReports,
  projectDelays,
  projectExpenses,
  projectVariations,
} from '../../infrastructure/database/schema/execution.js';
import { invoices, vendorBills } from '../../infrastructure/database/schema/finance.js';
import { users } from '../../infrastructure/database/schema/identity.js';
import { companies } from '../../infrastructure/database/schema/organizations.js';
import {
  approvalEscalationLogs,
  companyCommercialSettings,
} from '../../infrastructure/database/schema/platform.js';
import { purchaseOrderRevisions, purchaseOrders } from '../../infrastructure/database/schema/procurement.js';
import { projectMembers } from '../../infrastructure/database/schema/projects.js';
import { auditEvents, notifications, outboxJobs } from '../../infrastructure/database/schema/shared.js';
import { recordAuditEvent } from './auditWriter.js';
import { createQuotationRepository } from '../engineering/quotation.repository.js';
import {
  ESCALATE_AFTER_BUSINESS_DAYS,
  REMINDER_AFTER_BUSINESS_DAYS,
  computeEscalationCycleKey,
  countBusinessDaysBetween,
  getBusinessDayString,
  isWorkingDay,
} from './platform.businessDays.js';
import { getEffectiveLeaveUserIdSetOnDate } from '../hr/effectiveLeave.js';
import { platformRepository } from './platform.repository.js';

// Moved to fileCleanup.ts (registry-guarded, quarantine-first). Re-exported so worker.ts keeps its import.
export { cleanupAbandonedStagingFiles } from './fileCleanup.js';

type ActiveUserInfo = {
  id: string;
  email: string;
  isOnLeave: boolean;
  leaveStartDate: string | null;
  leaveEndDate: string | null;
  coveringEmployeeId: string | null;
  onLeaveToday: boolean;
};

type UserGrantInfo = {
  companyPermissions: Set<string>;
  projectPermissions: Map<string, Set<string>>;
  isSystemAdminCompanyWide: boolean;
  hasAnyCompanyRole: boolean;
};

type EscalationEntityType =
  | 'design_package'
  | 'boq_design_head_review'
  | 'boq_purchase_review'
  | 'boq_admin_review'
  | 'quotation_revision'
  | 'purchase_order'
  | 'daily_progress_report'
  | 'project_delay'
  | 'project_variation'
  | 'project_expense'
  | 'customer_invoice'
  | 'vendor_bill'
  | 'amc_visit'
  | 'hr_attendance_regularization'
  | 'hr_leave_request'
  | 'hr_payroll_run'
  | 'hr_employee_advance';

type EscalationCandidate = {
  companyId: string;
  entityType: EscalationEntityType;
  entityId: string;
  cycleKey: string;
  docRef: string;
  link: string;
  submittedAt: Date;
  assigneeUserId: string | null;
  excludedUserIds: Set<string>;
  projectId: string | null;
  amcContractAccessUserIds?: Set<string>;
  hrReportingManagerUserId?: string | null;
};

type DigestEntry = {
  entityType: EscalationEntityType;
  entityId: string;
  summary: string;
  link: string;
};

function pluralDays(age: number): string {
  return age === 1 ? '1 business day' : `${age} business days`;
}

/**
 * Formats a PII-free summary line containing ONLY entity type, document identifier/revision, and SLA age.
 * Explicitly excludes amounts, customer names, margins, and free-text titles/notes.
 */
export function formatPiiFreeApprovalSummary(
  entityType: EscalationEntityType,
  docRef: string,
  ageBusinessDays: number,
): string {
  const days = pluralDays(ageBusinessDays);
  switch (entityType) {
    case 'design_package':
      return `Design package ${docRef} awaiting review — ${days}`;
    case 'boq_design_head_review':
      return `BOQ ${docRef} awaiting Design Head review — ${days}`;
    case 'boq_purchase_review':
      return `BOQ ${docRef} awaiting Purchase review — ${days}`;
    case 'boq_admin_review':
      return `BOQ ${docRef} awaiting Admin review — ${days}`;
    case 'quotation_revision':
      return `Quotation ${docRef} awaiting approval — ${days}`;
    case 'purchase_order':
      return `PO ${docRef} awaiting approval — ${days}`;
    case 'daily_progress_report':
      return `DPR ${docRef} awaiting review — ${days}`;
    case 'project_delay':
      return `Delay notice ${docRef} awaiting review — ${days}`;
    case 'project_variation':
      return `Variation ${docRef} awaiting review — ${days}`;
    case 'project_expense':
      return `Expense claim ${docRef} awaiting approval — ${days}`;
    case 'customer_invoice':
      return `Invoice ${docRef} awaiting approval — ${days}`;
    case 'vendor_bill':
      return `Vendor bill ${docRef} awaiting approval — ${days}`;
    case 'amc_visit':
      return `AMC visit ${docRef} awaiting verification — ${days}`;
    case 'hr_attendance_regularization':
      return `Attendance regularization ${docRef} awaiting approval — ${days}`;
    case 'hr_leave_request':
      return `Leave request ${docRef} awaiting approval — ${days}`;
    case 'hr_payroll_run':
      return `Payroll run ${docRef} awaiting approval — ${days}`;
    case 'hr_employee_advance':
      return `Employee advance ${docRef} awaiting approval — ${days}`;
  }
}

async function recordNoSupervisorAlertOncePerDay(companyId: string, now: Date) {
  const dayStr = getBusinessDayString(now);
  const startOfDay = new Date(now.getTime() - 24 * 60 * 60 * 1_000);
  logger.error({ companyId, dayStr }, 'No valid company-scoped escalation supervisor available');

  const [existingAudit] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.companyId, companyId),
        eq(auditEvents.action, 'platform.escalation.no_valid_supervisor'),
        eq(auditEvents.targetId, companyId),
        gte(auditEvents.occurredAt, startOfDay),
      ),
    )
    .limit(1);

  if (existingAudit) return;

  // Notify active company-wide system admins (or any active company admin if none are strictly company-scoped)
  const adminRows = await db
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
        eq(users.companyId, companyId),
        eq(users.status, 'active'),
        isNull(users.disabledAt),
        eq(roles.isActive, true),
        eq(roles.code, 'system_admin'),
        or(isNull(userRoleAssignments.validFrom), lte(userRoleAssignments.validFrom, now)),
        or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
      ),
    );
  const adminIds = Array.from(new Set(adminRows.map((r) => r.userId)));

  await db.transaction(async (tx) => {
    await recordAuditEvent(tx, {
      companyId,
      actorUserId: null,
      action: 'platform.escalation.no_valid_supervisor',
      targetType: 'company',
      targetId: companyId,
      requestId: `worker:escalation:${dayStr}`,
      metadata: {
        dayStr,
        notifiedAdminCount: adminIds.length,
      },
      occurredAt: now,
    });

    if (adminIds.length > 0) {
      await tx
        .insert(notifications)
        .values(
          adminIds.map((recipientUserId) => ({
            companyId,
            recipientUserId,
            type: 'platform.escalation_config_alert',
            severity: 'warning' as const,
            title: 'Escalation warning: No valid supervisor available',
            message:
              'Overdue approvals could not escalate because no active, non-on-leave company-scoped management or system_admin supervisor is eligible.',
            link: '/admin/company-settings',
            targetType: 'company',
            targetId: companyId,
            dedupKey: `escalation-no-supervisor:${companyId}:${dayStr}`,
          })),
        )
        .onConflictDoNothing();
    }
  });
}

/**
 * Collects eligible company-scoped escalation supervisors in priority order:
 * 1) `company_commercial_settings.default_supervisor_user_id` if active, not disabled, not on leave today,
 *    and holding at least one active company-scoped role assignment valid at `now`.
 * 2) Active, non-disabled, non-on-leave users holding an active company-scoped (`branch_id IS NULL`)
 *    `management` or `system_admin` role assignment valid at `now`.
 */
export async function collectSupervisorUserIds(companyId: string, now: Date): Promise<string[]> {
  const dayStr = getBusinessDayString(now);

  const [[settingsRow], assignmentRows] = await Promise.all([
    db
      .select({ defaultSupervisorUserId: companyCommercialSettings.defaultSupervisorUserId })
      .from(companyCommercialSettings)
      .where(eq(companyCommercialSettings.companyId, companyId))
      .limit(1),
    db
      .select({
        userId: users.id,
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
          isNull(userRoleAssignments.branchId), // strictly company-scoped
          or(isNull(userRoleAssignments.validFrom), lte(userRoleAssignments.validFrom, now)),
          or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
        ),
      ),
  ]);

  const companyRoleEligible = new Set<string>();
  const mgmtOrAdminEligible = new Set<string>();
  const onLeaveUserIds = await getEffectiveLeaveUserIdSetOnDate(
    db,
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
    if (onLeaveUserIds.has(row.userId)) {
      continue;
    }
    companyRoleEligible.add(row.userId);
    if (row.roleCode === 'management' || row.roleCode === 'system_admin') {
      mgmtOrAdminEligible.add(row.userId);
    }
  }

  const ordered = new Set<string>();
  if (
    settingsRow?.defaultSupervisorUserId &&
    companyRoleEligible.has(settingsRow.defaultSupervisorUserId)
  ) {
    ordered.add(settingsRow.defaultSupervisorUserId);
  }
  for (const uid of [...mgmtOrAdminEligible].sort()) {
    ordered.add(uid);
  }

  return [...ordered];
}

async function loadCompanyUserContext(companyId: string, now: Date) {
  const dayStr = getBusinessDayString(now);

  const [userRows, rolePermRows, directGrantRows, memberRows] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        isOnLeave: users.isOnLeave,
        leaveStartDate: users.leaveStartDate,
        leaveEndDate: users.leaveEndDate,
        coveringEmployeeId: users.coveringEmployeeId,
      })
      .from(users)
      .where(
        and(
          eq(users.companyId, companyId),
          eq(users.status, 'active'),
          isNull(users.disabledAt),
        ),
      ),
    db
      .select({
        userId: userRoleAssignments.userId,
        branchId: userRoleAssignments.branchId,
        roleCode: roles.code,
        permissionCode: rolePermissions.permissionCode,
      })
      .from(userRoleAssignments)
      .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(
        and(
          eq(userRoleAssignments.companyId, companyId),
          eq(roles.companyId, companyId),
          eq(roles.isActive, true),
          or(isNull(userRoleAssignments.validFrom), lte(userRoleAssignments.validFrom, now)),
          or(isNull(userRoleAssignments.validUntil), gt(userRoleAssignments.validUntil, now)),
        ),
      ),
    db
      .select({
        userId: scopedGrants.userId,
        scopeKind: scopedGrants.scopeKind,
        scopeId: scopedGrants.scopeId,
        permissionCode: scopedGrants.permissionCode,
      })
      .from(scopedGrants)
      .where(
        and(
          eq(scopedGrants.companyId, companyId),
          or(isNull(scopedGrants.validFrom), lte(scopedGrants.validFrom, now)),
          or(isNull(scopedGrants.validUntil), gt(scopedGrants.validUntil, now)),
        ),
      ),
    db
      .select({
        projectId: projectMembers.projectId,
        userId: projectMembers.userId,
      })
      .from(projectMembers)
      .where(eq(projectMembers.companyId, companyId)),
  ]);

  const activeUsersOnLeaveIds = await getEffectiveLeaveUserIdSetOnDate(
    db,
    companyId,
    userRows.map((row) => ({
      id: row.id,
      isOnLeave: row.isOnLeave,
      leaveStartDate: row.leaveStartDate,
      leaveEndDate: row.leaveEndDate,
    })),
    dayStr,
  );

  const activeUsers = new Map<string, ActiveUserInfo>();
  for (const row of userRows) {
    activeUsers.set(row.id, {
      id: row.id,
      email: row.email,
      isOnLeave: row.isOnLeave,
      leaveStartDate: row.leaveStartDate,
      leaveEndDate: row.leaveEndDate,
      coveringEmployeeId: row.coveringEmployeeId,
      onLeaveToday: activeUsersOnLeaveIds.has(row.id),
    });
  }

  const grantsByUser = new Map<string, UserGrantInfo>();
  const ensureGrant = (uid: string): UserGrantInfo => {
    let existing = grantsByUser.get(uid);
    if (!existing) {
      existing = {
        companyPermissions: new Set<string>(),
        projectPermissions: new Map<string, Set<string>>(),
        isSystemAdminCompanyWide: false,
        hasAnyCompanyRole: false,
      };
      grantsByUser.set(uid, existing);
    }
    return existing;
  };

  // Users with at least one role permission (note: branch-scoped permissions also satisfy module route permissions when joined with project membership)
  const userAllPerms = new Map<string, Set<string>>();
  const ensureAllPerm = (uid: string) => {
    let s = userAllPerms.get(uid);
    if (!s) {
      s = new Set<string>();
      userAllPerms.set(uid, s);
    }
    return s;
  };

  for (const row of rolePermRows) {
    if (!activeUsers.has(row.userId)) continue;
    ensureAllPerm(row.userId).add(row.permissionCode);
    if (row.branchId === null) {
      const g = ensureGrant(row.userId);
      g.hasAnyCompanyRole = true;
      g.companyPermissions.add(row.permissionCode);
      if (row.roleCode === 'system_admin' || row.permissionCode === 'system.access.all') {
        g.isSystemAdminCompanyWide = true;
      }
    }
  }

  for (const row of directGrantRows) {
    if (!activeUsers.has(row.userId)) continue;
    ensureAllPerm(row.userId).add(row.permissionCode);
    const g = ensureGrant(row.userId);
    if (row.scopeKind === 'company') {
      g.companyPermissions.add(row.permissionCode);
      if (row.permissionCode === 'system.access.all') {
        g.isSystemAdminCompanyWide = true;
      }
    } else if (row.scopeKind === 'project' && row.scopeId) {
      let set = g.projectPermissions.get(row.scopeId);
      if (!set) {
        set = new Set<string>();
        g.projectPermissions.set(row.scopeId, set);
      }
      set.add(row.permissionCode);
    }
  }

  const projectMemberUsers = new Map<string, Set<string>>();
  for (const row of memberRows) {
    let set = projectMemberUsers.get(row.projectId);
    if (!set) {
      set = new Set<string>();
      projectMemberUsers.set(row.projectId, set);
    }
    set.add(row.userId);
  }

  return { activeUsers, grantsByUser, userAllPerms, projectMemberUsers };
}

function userHasAnyPermissionOrAdmin(
  userAllPerms: Map<string, Set<string>>,
  userId: string,
  requiredPermissions: readonly string[],
): boolean {
  const perms = userAllPerms.get(userId);
  if (!perms) return false;
  if (perms.has('system.access.all')) return true;
  return requiredPermissions.some((code) => perms.has(code));
}

function resolveReminderRecipients(params: {
  candidate: EscalationCandidate;
  activeUsers: Map<string, ActiveUserInfo>;
  grantsByUser: Map<string, UserGrantInfo>;
  userAllPerms: Map<string, Set<string>>;
  projectMemberUsers: Map<string, Set<string>>;
  quotationApproverIds: Set<string>;
}): string[] {
  const {
    candidate,
    activeUsers,
    grantsByUser,
    userAllPerms,
    projectMemberUsers,
    quotationApproverIds,
  } = params;

  const isEligibleRecipient = (uid: string) => {
    const info = activeUsers.get(uid);
    return Boolean(info && !info.onLeaveToday && !candidate.excludedUserIds.has(uid));
  };

  // 1. Named assignee (redirect to coveringEmployeeId when assignee is currently on leave)
  if (candidate.assigneeUserId) {
    const assignee = activeUsers.get(candidate.assigneeUserId);
    if (assignee) {
      if (!assignee.onLeaveToday && !candidate.excludedUserIds.has(assignee.id)) {
        return [assignee.id];
      }
      if (assignee.onLeaveToday && assignee.coveringEmployeeId) {
        const cover = activeUsers.get(assignee.coveringEmployeeId);
        if (cover && !cover.onLeaveToday && !candidate.excludedUserIds.has(cover.id)) {
          return [cover.id];
        }
      }
    }
  }

  // 2. Unassigned (or unavailable assignee/cover): resolve eligible approvers by permission & scope
  const matched = new Set<string>();
  const availableUsers = [...activeUsers.values()].filter((u) => isEligibleRecipient(u.id));

  switch (candidate.entityType) {
    case 'quotation_revision': {
      for (const uid of quotationApproverIds) {
        if (isEligibleRecipient(uid)) matched.add(uid);
      }
      break;
    }
    case 'design_package':
    case 'boq_design_head_review': {
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (
          g?.isSystemAdminCompanyWide ||
          g?.companyPermissions.has('engineering.design.review')
        ) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'boq_purchase_review': {
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (
          g?.isSystemAdminCompanyWide ||
          g?.companyPermissions.has('engineering.boq.costing') ||
          g?.companyPermissions.has('engineering.design.review')
        ) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'boq_admin_review': {
      for (const u of availableUsers) {
        if (grantsByUser.get(u.id)?.isSystemAdminCompanyWide) matched.add(u.id);
      }
      break;
    }
    case 'purchase_order': {
      const members = candidate.projectId ? projectMemberUsers.get(candidate.projectId) : undefined;
      for (const u of availableUsers) {
        if (!userHasAnyPermissionOrAdmin(userAllPerms, u.id, ['procurement.purchase_order.approve'])) {
          continue;
        }
        const g = grantsByUser.get(u.id);
        if (g?.isSystemAdminCompanyWide) {
          matched.add(u.id);
          continue;
        }
        if (candidate.projectId === null) {
          // Non-project PO scope allows company-wide procurement approve/manage/issue
          const perms = userAllPerms.get(u.id);
          if (
            perms?.has('procurement.purchase_order.approve') ||
            perms?.has('procurement.purchase_order.manage') ||
            perms?.has('procurement.purchase_order.issue')
          ) {
            matched.add(u.id);
          }
        } else if (members?.has(u.id)) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'daily_progress_report':
    case 'project_delay':
    case 'project_variation':
    case 'project_expense': {
      const reqPerms =
        candidate.entityType === 'daily_progress_report'
          ? ['project.daily_report.review']
          : candidate.entityType === 'project_delay'
            ? ['project.delay.review']
            : candidate.entityType === 'project_variation'
              ? ['project.variation.review', 'project.variation.approve']
              : ['project.expense.review'];
      const members = candidate.projectId ? projectMemberUsers.get(candidate.projectId) : undefined;
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (g?.isSystemAdminCompanyWide) {
          matched.add(u.id);
          continue;
        }
        const projPerms = candidate.projectId
          ? g?.projectPermissions.get(candidate.projectId)
          : undefined;
        const hasDirectProjPerm = Boolean(projPerms && reqPerms.some((p) => projPerms.has(p)));
        const hasCompanyPerm = Boolean(reqPerms.some((p) => g?.companyPermissions.has(p)));
        const isProjMemberWithRolePerm =
          Boolean(members?.has(u.id)) && userHasAnyPermissionOrAdmin(userAllPerms, u.id, reqPerms);
        if (hasDirectProjPerm || (hasCompanyPerm && members?.has(u.id)) || isProjMemberWithRolePerm) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'customer_invoice':
    case 'vendor_bill': {
      const reqPerm =
        candidate.entityType === 'customer_invoice'
          ? 'finance.invoice.approve'
          : 'finance.vendor_bill.approve';
      const members = candidate.projectId ? projectMemberUsers.get(candidate.projectId) : undefined;
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (g?.isSystemAdminCompanyWide) {
          matched.add(u.id);
          continue;
        }
        const hasCompanyFinApprove = Boolean(g?.companyPermissions.has(reqPerm));
        const hasProjectFinApprove =
          Boolean(members?.has(u.id)) &&
          userHasAnyPermissionOrAdmin(userAllPerms, u.id, [reqPerm]);
        if (hasCompanyFinApprove || hasProjectFinApprove) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'amc_visit': {
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (g?.isSystemAdminCompanyWide || g?.companyPermissions.has('amc.visit.verify')) {
          matched.add(u.id);
          continue;
        }
        if (
          candidate.amcContractAccessUserIds?.has(u.id) &&
          userHasAnyPermissionOrAdmin(userAllPerms, u.id, ['amc.visit.verify'])
        ) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'hr_attendance_regularization': {
      if (candidate.hrReportingManagerUserId) {
        const mgr = activeUsers.get(candidate.hrReportingManagerUserId);
        const targetUid =
          mgr && !mgr.onLeaveToday
            ? mgr.id
            : mgr?.onLeaveToday && mgr.coveringEmployeeId
              ? mgr.coveringEmployeeId
              : null;
        if (
          targetUid &&
          isEligibleRecipient(targetUid) &&
          userHasAnyPermissionOrAdmin(userAllPerms, targetUid, [
            'hr.attendance.approve',
            'hr.attendance.manage',
          ])
        ) {
          matched.add(targetUid);
          break;
        }
      }
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (g?.isSystemAdminCompanyWide || g?.companyPermissions.has('hr.attendance.manage')) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'hr_leave_request': {
      if (candidate.hrReportingManagerUserId) {
        const mgr = activeUsers.get(candidate.hrReportingManagerUserId);
        const targetUid =
          mgr && !mgr.onLeaveToday
            ? mgr.id
            : mgr?.onLeaveToday && mgr.coveringEmployeeId
              ? mgr.coveringEmployeeId
              : null;
        if (
          targetUid &&
          isEligibleRecipient(targetUid) &&
          userHasAnyPermissionOrAdmin(userAllPerms, targetUid, [
            'hr.leave.approve',
            'hr.leave.manage',
          ])
        ) {
          matched.add(targetUid);
          break;
        }
      }
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (g?.isSystemAdminCompanyWide || g?.companyPermissions.has('hr.leave.manage')) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'hr_payroll_run': {
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (g?.isSystemAdminCompanyWide || g?.companyPermissions.has('hr.payroll.approve')) {
          matched.add(u.id);
        }
      }
      break;
    }
    case 'hr_employee_advance': {
      for (const u of availableUsers) {
        const g = grantsByUser.get(u.id);
        if (g?.isSystemAdminCompanyWide || g?.companyPermissions.has('hr.advance.approve')) {
          matched.add(u.id);
        }
      }
      break;
    }
  }

  return [...matched].sort();
}

export async function processApprovalEscalations(now = new Date()): Promise<{
  remindersSent: number;
  escalationsSent: number;
}> {
  let remindersSent = 0;
  let escalationsSent = 0;

  const companyRows = await db.select({ id: companies.id }).from(companies);
  const engineeringEnabled = isModuleEnabled('engineering');
  const procurementEnabled = isModuleEnabled('procurement');
  const executionEnabled = isModuleEnabled('execution');
  const financeEnabled = isModuleEnabled('finance');
  const amcEnabled = isModuleEnabled('amc');
  const hrEnabled = isModuleEnabled('hr');
  const quotationRepo = createQuotationRepository(db);
  const todayIst = getBusinessDayString(now);
  const runBatchKey = `${todayIst}:${now.getTime()}`;

  for (const company of companyRows) {
    const companyId = company.id;
    const holidayDates = await platformRepository.listActiveHolidayDates(companyId);
    if (!isWorkingDay(todayIst, undefined, holidayDates)) {
      continue;
    }

    const candidates: EscalationCandidate[] = [];

    const [
      designRows,
      boqDhRows,
      boqPrRows,
      boqAdminRows,
      quoteRows,
      poRows,
      dprRows,
      delayRows,
      varRows,
      expRows,
      invRows,
      billRows,
      visitRows,
      hrRegRows,
      hrLeaveRows,
      hrPayrollRows,
      hrAdvanceRows,
    ] = await Promise.all([
      engineeringEnabled
        ? db
            .select({
              id: designPackageRevisions.id,
              designJobId: designPackageRevisions.designJobId,
              revisionNumber: designPackageRevisions.revisionNumber,
              submittedAt: designPackageRevisions.submittedAt,
              createdAt: designPackageRevisions.createdAt,
              submittedByUserId: designPackageRevisions.submittedByUserId,
              assigneeUserId: designJobs.designHeadUserId,
            })
            .from(designPackageRevisions)
            .innerJoin(designJobs, eq(designJobs.id, designPackageRevisions.designJobId))
            .where(
              and(
                eq(designPackageRevisions.companyId, companyId),
                eq(designPackageRevisions.status, 'submitted'),
              ),
            )
        : Promise.resolve([]),
      engineeringEnabled
        ? db
            .select({
              id: boqRevisions.id,
              designJobId: boqRevisions.designJobId,
              revisionNumber: boqRevisions.revisionNumber,
              submittedAt: boqRevisions.submittedAt,
              createdAt: boqRevisions.createdAt,
              submittedByUserId: boqRevisions.submittedByUserId,
              assigneeUserId: designJobs.designHeadUserId,
            })
            .from(boqRevisions)
            .innerJoin(designJobs, eq(designJobs.id, boqRevisions.designJobId))
            .where(and(eq(boqRevisions.companyId, companyId), eq(boqRevisions.status, 'design_head_review')))
        : Promise.resolve([]),
      engineeringEnabled
        ? db
            .select({
              id: boqRevisions.id,
              designJobId: boqRevisions.designJobId,
              revisionNumber: boqRevisions.revisionNumber,
              submittedAt: boqRevisions.submittedAt,
              createdAt: boqRevisions.createdAt,
              submittedByUserId: boqRevisions.submittedByUserId,
              assigneeUserId: boqRevisions.purchaseHeadUserId,
            })
            .from(boqRevisions)
            .where(and(eq(boqRevisions.companyId, companyId), eq(boqRevisions.status, 'purchase_review')))
        : Promise.resolve([]),
      engineeringEnabled
        ? db
            .select({
              id: boqRevisions.id,
              designJobId: boqRevisions.designJobId,
              revisionNumber: boqRevisions.revisionNumber,
              submittedAt: boqRevisions.submittedAt,
              createdAt: boqRevisions.createdAt,
              submittedByUserId: boqRevisions.submittedByUserId,
              assigneeUserId: boqRevisions.adminApproverUserId,
            })
            .from(boqRevisions)
            .where(and(eq(boqRevisions.companyId, companyId), eq(boqRevisions.status, 'admin_review')))
        : Promise.resolve([]),
      engineeringEnabled
        ? db
            .select({
              id: quotationRevisions.id,
              designJobId: quotations.designJobId,
              quotationNumber: quotations.quotationNumber,
              revisionNumber: quotationRevisions.revisionNumber,
              submittedAt: quotationRevisions.submittedAt,
              createdAt: quotationRevisions.createdAt,
              submittedByUserId: quotationRevisions.submittedByUserId,
            })
            .from(quotationRevisions)
            .innerJoin(quotations, eq(quotations.id, quotationRevisions.quotationId))
            .where(and(eq(quotationRevisions.companyId, companyId), eq(quotationRevisions.status, 'submitted')))
        : Promise.resolve([]),
      procurementEnabled
        ? db
            .select({
              id: purchaseOrders.id,
              poNumber: purchaseOrders.poNumber,
              projectId: purchaseOrders.projectId,
              updatedAt: purchaseOrders.updatedAt,
              createdByUserId: purchaseOrders.createdByUserId,
            })
            .from(purchaseOrders)
            .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.status, 'pending_approval')))
        : Promise.resolve([]),
      executionEnabled
        ? db
            .select({
              id: dailyProgressReports.id,
              projectId: dailyProgressReports.projectId,
              reportNumber: dailyProgressReports.reportNumber,
              submittedAt: dailyProgressReports.submittedAt,
              createdAt: dailyProgressReports.createdAt,
              siteEngineerUserId: dailyProgressReports.siteEngineerUserId,
            })
            .from(dailyProgressReports)
            .where(and(eq(dailyProgressReports.companyId, companyId), eq(dailyProgressReports.status, 'submitted')))
        : Promise.resolve([]),
      executionEnabled
        ? db
            .select({
              id: projectDelays.id,
              projectId: projectDelays.projectId,
              delayNumber: projectDelays.delayNumber,
              createdAt: projectDelays.createdAt,
              reportedByUserId: projectDelays.reportedByUserId,
            })
            .from(projectDelays)
            .where(
              and(
                eq(projectDelays.companyId, companyId),
                inArray(projectDelays.status, ['reported', 'under_review']),
              ),
            )
        : Promise.resolve([]),
      executionEnabled
        ? db
            .select({
              id: projectVariations.id,
              projectId: projectVariations.projectId,
              variationNumber: projectVariations.variationNumber,
              createdAt: projectVariations.createdAt,
              initiatorUserId: projectVariations.initiatorUserId,
            })
            .from(projectVariations)
            .where(
              and(
                eq(projectVariations.companyId, companyId),
                inArray(projectVariations.status, ['under_review', 'approved_internal', 'submitted_to_customer']),
              ),
            )
        : Promise.resolve([]),
      executionEnabled
        ? db
            .select({
              id: projectExpenses.id,
              projectId: projectExpenses.projectId,
              expenseNumber: projectExpenses.expenseNumber,
              createdAt: projectExpenses.createdAt,
              submittedByUserId: projectExpenses.submittedByUserId,
            })
            .from(projectExpenses)
            .where(and(eq(projectExpenses.companyId, companyId), eq(projectExpenses.status, 'submitted')))
        : Promise.resolve([]),
      financeEnabled
        ? db
            .select({
              id: invoices.id,
              projectId: invoices.projectId,
              invoiceNumber: invoices.invoiceNumber,
              updatedAt: invoices.updatedAt,
              createdByUserId: invoices.createdByUserId,
            })
            .from(invoices)
            .where(and(eq(invoices.companyId, companyId), eq(invoices.status, 'pending_approval')))
        : Promise.resolve([]),
      financeEnabled
        ? db
            .select({
              id: vendorBills.id,
              projectId: vendorBills.projectId,
              billEntryNumber: vendorBills.billEntryNumber,
              updatedAt: vendorBills.updatedAt,
              createdByUserId: vendorBills.createdByUserId,
            })
            .from(vendorBills)
            .where(and(eq(vendorBills.companyId, companyId), eq(vendorBills.status, 'pending_approval')))
        : Promise.resolve([]),
      amcEnabled
        ? db
            .select({
              id: amcVisits.id,
              amcContractId: amcVisits.amcContractId,
              visitNumber: amcVisits.visitNumber,
              completedAt: amcVisits.completedAt,
              updatedAt: amcVisits.updatedAt,
              completedByUserId: amcVisits.completedByUserId,
              assignedManagerUserId: amcContracts.assignedManagerUserId,
              defaultTechnicianUserId: amcContracts.defaultTechnicianUserId,
              contractCreatedByUserId: amcContracts.createdByUserId,
            })
            .from(amcVisits)
            .innerJoin(amcContracts, eq(amcContracts.id, amcVisits.amcContractId))
            .where(and(eq(amcVisits.companyId, companyId), eq(amcVisits.status, 'completed')))
        : Promise.resolve([]),
      hrEnabled
        ? (() => {
            const mgrEmployees = alias(hrEmployees, 'hr_esc_mgr_emp');
            return db
              .select({
                id: hrAttendanceRegularizations.id,
                requestNumber: hrAttendanceRegularizations.requestNumber,
                createdAt: hrAttendanceRegularizations.createdAt,
                requestedByUserId: hrAttendanceRegularizations.requestedByUserId,
                employeeUserId: hrEmployees.userId,
                managerUserId: mgrEmployees.userId,
              })
              .from(hrAttendanceRegularizations)
              .innerJoin(hrEmployees, eq(hrEmployees.id, hrAttendanceRegularizations.employeeId))
              .leftJoin(mgrEmployees, eq(mgrEmployees.id, hrEmployees.reportingManagerEmployeeId))
              .where(
                and(
                  eq(hrAttendanceRegularizations.companyId, companyId),
                  eq(hrAttendanceRegularizations.status, 'pending'),
                ),
              );
          })()
        : Promise.resolve([]),
      hrEnabled
        ? (() => {
            const mgrEmployees = alias(hrEmployees, 'hr_leave_esc_mgr_emp');
            return db
              .select({
                id: hrLeaveRequests.id,
                requestNumber: hrLeaveRequests.requestNumber,
                createdAt: hrLeaveRequests.createdAt,
                requestedByUserId: hrLeaveRequests.requestedByUserId,
                employeeUserId: hrEmployees.userId,
                managerUserId: mgrEmployees.userId,
              })
              .from(hrLeaveRequests)
              .innerJoin(hrEmployees, eq(hrEmployees.id, hrLeaveRequests.employeeId))
              .leftJoin(mgrEmployees, eq(mgrEmployees.id, hrEmployees.reportingManagerEmployeeId))
              .where(
                and(
                  eq(hrLeaveRequests.companyId, companyId),
                  eq(hrLeaveRequests.status, 'pending'),
                ),
              );
          })()
        : Promise.resolve([]),
      hrEnabled
        ? db
            .select({
              id: hrPayrollRuns.id,
              runNumber: hrPayrollRuns.runNumber,
              submittedAt: hrPayrollRuns.submittedAt,
              createdAt: hrPayrollRuns.createdAt,
              preparedByUserId: hrPayrollRuns.preparedByUserId,
              submittedByUserId: hrPayrollRuns.submittedByUserId,
            })
            .from(hrPayrollRuns)
            .where(
              and(
                eq(hrPayrollRuns.companyId, companyId),
                eq(hrPayrollRuns.status, 'submitted'),
              ),
            )
        : Promise.resolve([]),
      hrEnabled
        ? db
            .select({
              id: hrEmployeeAdvances.id,
              advanceNumber: hrEmployeeAdvances.advanceNumber,
              createdAt: hrEmployeeAdvances.createdAt,
              requestedByUserId: hrEmployeeAdvances.requestedByUserId,
              employeeUserId: hrEmployees.userId,
            })
            .from(hrEmployeeAdvances)
            .innerJoin(hrEmployees, eq(hrEmployees.id, hrEmployeeAdvances.employeeId))
            .where(
              and(
                eq(hrEmployeeAdvances.companyId, companyId),
                eq(hrEmployeeAdvances.status, 'pending'),
              ),
            )
        : Promise.resolve([]),
    ]);

    const boqIds = [...boqDhRows, ...boqPrRows, ...boqAdminRows].map((b) => b.id);
    const quoteIds = quoteRows.map((q) => q.id);
    const poIds = poRows.map((p) => p.id);

    const [boqContributorRows, quoteContributorRows, poPreparerRows] = await Promise.all([
      boqIds.length > 0
        ? db
            .select({
              boqRevisionId: boqRevisionContributors.boqRevisionId,
              userId: boqRevisionContributors.userId,
            })
            .from(boqRevisionContributors)
            .where(
              and(
                eq(boqRevisionContributors.companyId, companyId),
                inArray(boqRevisionContributors.boqRevisionId, boqIds),
              ),
            )
        : Promise.resolve([]),
      quoteIds.length > 0
        ? db
            .select({
              quotationRevisionId: quotationRevisionContributors.quotationRevisionId,
              userId: quotationRevisionContributors.userId,
            })
            .from(quotationRevisionContributors)
            .where(
              and(
                eq(quotationRevisionContributors.companyId, companyId),
                inArray(quotationRevisionContributors.quotationRevisionId, quoteIds),
              ),
            )
        : Promise.resolve([]),
      poIds.length > 0
        ? db
            .select({
              purchaseOrderId: purchaseOrderRevisions.purchaseOrderId,
              preparedByUserId: purchaseOrderRevisions.preparedByUserId,
            })
            .from(purchaseOrderRevisions)
            .where(
              and(
                eq(purchaseOrderRevisions.companyId, companyId),
                inArray(purchaseOrderRevisions.purchaseOrderId, poIds),
                eq(purchaseOrderRevisions.status, 'submitted'),
              ),
            )
        : Promise.resolve([]),
    ]);

    const boqContributorsById = new Map<string, Set<string>>();
    for (const row of boqContributorRows) {
      let s = boqContributorsById.get(row.boqRevisionId);
      if (!s) {
        s = new Set<string>();
        boqContributorsById.set(row.boqRevisionId, s);
      }
      s.add(row.userId);
    }

    const quoteContributorsById = new Map<string, Set<string>>();
    for (const row of quoteContributorRows) {
      let s = quoteContributorsById.get(row.quotationRevisionId);
      if (!s) {
        s = new Set<string>();
        quoteContributorsById.set(row.quotationRevisionId, s);
      }
      s.add(row.userId);
    }

    const poPreparersById = new Map<string, Set<string>>();
    for (const row of poPreparerRows) {
      let s = poPreparersById.get(row.purchaseOrderId);
      if (!s) {
        s = new Set<string>();
        poPreparersById.set(row.purchaseOrderId, s);
      }
      s.add(row.preparedByUserId);
    }

    for (const r of designRows) {
      const subAt = r.submittedAt ?? r.createdAt;
      candidates.push({
        companyId,
        entityType: 'design_package',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: `R${r.revisionNumber}`,
        link: `/engineering/design-jobs/${r.designJobId}`,
        submittedAt: subAt,
        assigneeUserId: r.assigneeUserId,
        excludedUserIds: new Set(r.submittedByUserId ? [r.submittedByUserId] : []),
        projectId: null,
      });
    }
    for (const r of boqDhRows) {
      const subAt = r.submittedAt ?? r.createdAt;
      const excluded = new Set(boqContributorsById.get(r.id) ?? []);
      if (r.submittedByUserId) excluded.add(r.submittedByUserId);
      candidates.push({
        companyId,
        entityType: 'boq_design_head_review',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: `R${r.revisionNumber}`,
        link: `/engineering/design-jobs/${r.designJobId}/boq`,
        submittedAt: subAt,
        assigneeUserId: r.assigneeUserId,
        excludedUserIds: excluded,
        projectId: null,
      });
    }
    for (const r of boqPrRows) {
      const subAt = r.submittedAt ?? r.createdAt;
      const excluded = new Set(boqContributorsById.get(r.id) ?? []);
      if (r.submittedByUserId) excluded.add(r.submittedByUserId);
      candidates.push({
        companyId,
        entityType: 'boq_purchase_review',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: `R${r.revisionNumber}`,
        link: `/engineering/design-jobs/${r.designJobId}/boq`,
        submittedAt: subAt,
        assigneeUserId: r.assigneeUserId,
        excludedUserIds: excluded,
        projectId: null,
      });
    }
    for (const r of boqAdminRows) {
      const subAt = r.submittedAt ?? r.createdAt;
      const excluded = new Set(boqContributorsById.get(r.id) ?? []);
      if (r.submittedByUserId) excluded.add(r.submittedByUserId);
      candidates.push({
        companyId,
        entityType: 'boq_admin_review',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: `R${r.revisionNumber}`,
        link: `/engineering/design-jobs/${r.designJobId}/boq`,
        submittedAt: subAt,
        assigneeUserId: r.assigneeUserId,
        excludedUserIds: excluded,
        projectId: null,
      });
    }
    for (const r of quoteRows) {
      const subAt = r.submittedAt ?? r.createdAt;
      const excluded = new Set(quoteContributorsById.get(r.id) ?? []);
      if (r.submittedByUserId) excluded.add(r.submittedByUserId);
      candidates.push({
        companyId,
        entityType: 'quotation_revision',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: `${r.quotationNumber} R${r.revisionNumber}`,
        link: `/engineering/design-jobs/${r.designJobId}/quotations`,
        submittedAt: subAt,
        assigneeUserId: null,
        excludedUserIds: excluded,
        projectId: null,
      });
    }
    for (const r of poRows) {
      const excluded = new Set(poPreparersById.get(r.id) ?? []);
      if (r.createdByUserId) excluded.add(r.createdByUserId);
      candidates.push({
        companyId,
        entityType: 'purchase_order',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.updatedAt),
        docRef: r.poNumber,
        link: `/procurement/purchase-orders/${r.id}`,
        submittedAt: r.updatedAt,
        assigneeUserId: null,
        excludedUserIds: excluded,
        projectId: r.projectId,
      });
    }
    for (const r of dprRows) {
      const subAt = r.submittedAt ?? r.createdAt;
      candidates.push({
        companyId,
        entityType: 'daily_progress_report',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: r.reportNumber,
        link: `/projects/${r.projectId}?tab=dpr`,
        submittedAt: subAt,
        assigneeUserId: null,
        excludedUserIds: new Set(r.siteEngineerUserId ? [r.siteEngineerUserId] : []),
        projectId: r.projectId,
      });
    }
    for (const r of delayRows) {
      candidates.push({
        companyId,
        entityType: 'project_delay',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.createdAt),
        docRef: r.delayNumber,
        link: `/projects/${r.projectId}?tab=delays`,
        submittedAt: r.createdAt,
        assigneeUserId: null,
        excludedUserIds: new Set(r.reportedByUserId ? [r.reportedByUserId] : []),
        projectId: r.projectId,
      });
    }
    for (const r of varRows) {
      candidates.push({
        companyId,
        entityType: 'project_variation',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.createdAt),
        docRef: r.variationNumber,
        link: `/projects/${r.projectId}?tab=variations`,
        submittedAt: r.createdAt,
        assigneeUserId: null,
        excludedUserIds: new Set(r.initiatorUserId ? [r.initiatorUserId] : []),
        projectId: r.projectId,
      });
    }
    for (const r of expRows) {
      candidates.push({
        companyId,
        entityType: 'project_expense',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.createdAt),
        docRef: r.expenseNumber,
        link: `/projects/${r.projectId}?tab=expenses`,
        submittedAt: r.createdAt,
        assigneeUserId: null,
        excludedUserIds: new Set(r.submittedByUserId ? [r.submittedByUserId] : []),
        projectId: r.projectId,
      });
    }
    for (const r of invRows) {
      candidates.push({
        companyId,
        entityType: 'customer_invoice',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.updatedAt),
        docRef: r.invoiceNumber,
        link: `/finance/invoices?search=${encodeURIComponent(r.invoiceNumber)}`,
        submittedAt: r.updatedAt,
        assigneeUserId: null,
        excludedUserIds: new Set(r.createdByUserId ? [r.createdByUserId] : []),
        projectId: r.projectId,
      });
    }
    for (const r of billRows) {
      candidates.push({
        companyId,
        entityType: 'vendor_bill',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.updatedAt),
        docRef: r.billEntryNumber,
        link: `/finance/vendor-bills?search=${encodeURIComponent(r.billEntryNumber)}`,
        submittedAt: r.updatedAt,
        assigneeUserId: null,
        excludedUserIds: new Set(r.createdByUserId ? [r.createdByUserId] : []),
        projectId: r.projectId,
      });
    }
    for (const r of visitRows) {
      const subAt = r.completedAt ?? r.updatedAt;
      const accessIds = new Set(
        [r.assignedManagerUserId, r.defaultTechnicianUserId, r.contractCreatedByUserId].filter(
          (id): id is string => Boolean(id),
        ),
      );
      candidates.push({
        companyId,
        entityType: 'amc_visit',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: r.visitNumber,
        link: `/amc/contracts/${r.amcContractId}`,
        submittedAt: subAt,
        assigneeUserId: null,
        excludedUserIds: new Set(r.completedByUserId ? [r.completedByUserId] : []),
        projectId: null,
        amcContractAccessUserIds: accessIds,
      });
    }
    for (const r of hrRegRows) {
      const excluded = new Set<string>([r.requestedByUserId]);
      if (r.employeeUserId) excluded.add(r.employeeUserId);
      candidates.push({
        companyId,
        entityType: 'hr_attendance_regularization',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.createdAt),
        docRef: r.requestNumber,
        link: '/hr/attendance/regularizations?status=pending',
        submittedAt: r.createdAt,
        assigneeUserId: null,
        excludedUserIds: excluded,
        projectId: null,
        hrReportingManagerUserId: r.managerUserId,
      });
    }
    for (const r of hrPayrollRows) {
      const subAt = r.submittedAt ?? r.createdAt;
      const excluded = new Set<string>([r.preparedByUserId]);
      if (r.submittedByUserId) excluded.add(r.submittedByUserId);
      candidates.push({
        companyId,
        entityType: 'hr_payroll_run',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: r.runNumber,
        link: `/hr/payroll/${r.id}`,
        submittedAt: subAt,
        assigneeUserId: null,
        excludedUserIds: excluded,
        projectId: null,
      });
    }
    for (const r of hrAdvanceRows) {
      const excluded = new Set<string>([r.requestedByUserId]);
      if (r.employeeUserId) excluded.add(r.employeeUserId);
      candidates.push({
        companyId,
        entityType: 'hr_employee_advance',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.createdAt),
        docRef: r.advanceNumber,
        link: '/hr/advances?status=pending',
        submittedAt: r.createdAt,
        assigneeUserId: null,
        excludedUserIds: excluded,
        projectId: null,
      });
    }
    for (const r of hrLeaveRows) {
      const excluded = new Set<string>([r.requestedByUserId]);
      if (r.employeeUserId) excluded.add(r.employeeUserId);
      candidates.push({
        companyId,
        entityType: 'hr_leave_request',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.createdAt),
        docRef: r.requestNumber,
        link: '/hr/leaves?status=pending',
        submittedAt: r.createdAt,
        assigneeUserId: null,
        excludedUserIds: excluded,
        projectId: null,
        hrReportingManagerUserId: r.managerUserId,
      });
    }
    for (const r of hrPayrollRows) {
      const subAt = r.submittedAt ?? r.createdAt;
      const excluded = new Set<string>([r.preparedByUserId]);
      if (r.submittedByUserId) excluded.add(r.submittedByUserId);
      candidates.push({
        companyId,
        entityType: 'hr_payroll_run',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(subAt),
        docRef: r.runNumber,
        link: `/hr/payroll/${r.id}`,
        submittedAt: subAt,
        assigneeUserId: null,
        excludedUserIds: excluded,
        projectId: null,
      });
    }
    for (const r of hrAdvanceRows) {
      const excluded = new Set<string>([r.requestedByUserId]);
      if (r.employeeUserId) excluded.add(r.employeeUserId);
      candidates.push({
        companyId,
        entityType: 'hr_employee_advance',
        entityId: r.id,
        cycleKey: computeEscalationCycleKey(r.createdAt),
        docRef: r.advanceNumber,
        link: '/hr/advances?status=pending',
        submittedAt: r.createdAt,
        assigneeUserId: null,
        excludedUserIds: excluded,
        projectId: null,
      });
    }

    if (candidates.length === 0) continue;

    const agedCandidates = candidates
      .map((c) => ({
        candidate: c,
        age: countBusinessDaysBetween(c.submittedAt, now, { holidayDates }),
      }))
      .filter((entry) => entry.age >= REMINDER_AFTER_BUSINESS_DAYS);

    if (agedCandidates.length === 0) continue;

    const [existingLogs, supervisors, userContext, quotationApprovers] = await Promise.all([
      db
        .select()
        .from(approvalEscalationLogs)
        .where(eq(approvalEscalationLogs.companyId, companyId)),
      collectSupervisorUserIds(companyId, now),
      loadCompanyUserContext(companyId, now),
      quoteRows.length > 0
        ? quotationRepo.listPermittedApproverUserIds(companyId, now)
        : Promise.resolve([]),
    ]);

    const hasEscalationDue = agedCandidates.some((e) => e.age >= ESCALATE_AFTER_BUSINESS_DAYS);
    if (hasEscalationDue && supervisors.length === 0) {
      await recordNoSupervisorAlertOncePerDay(companyId, now);
    }

    const logByCycle = new Map(
      existingLogs.map((l) => [`${l.entityType}:${l.entityId}:${l.cycleKey}`, l]),
    );
    const quotationApproverIds = new Set(quotationApprovers.map((a) => a.userId));

    const reminderDigestByUser = new Map<string, DigestEntry[]>();
    const escalationDigestByUser = new Map<string, DigestEntry[]>();

    await db.transaction(async (tx) => {
      for (const { candidate: c, age } of agedCandidates) {
        const existing = logByCycle.get(`${c.entityType}:${c.entityId}:${c.cycleKey}`);
        const summary = formatPiiFreeApprovalSummary(c.entityType, c.docRef, age);

        const reminderRecipients = resolveReminderRecipients({
          candidate: c,
          activeUsers: userContext.activeUsers,
          grantsByUser: userContext.grantsByUser,
          userAllPerms: userContext.userAllPerms,
          projectMemberUsers: userContext.projectMemberUsers,
          quotationApproverIds,
        });

        // 1-business-day reminder: ONLY to assignee (or covering employee) / eligible module approvers, never supervisors.
        if (
          age >= REMINDER_AFTER_BUSINESS_DAYS &&
          !existing?.reminderSentAt &&
          !existing?.escalatedAt &&
          reminderRecipients.length > 0
        ) {
          const [claimed] = await tx
            .insert(approvalEscalationLogs)
            .values({
              companyId,
              entityType: c.entityType,
              entityId: c.entityId,
              cycleKey: c.cycleKey,
              pendingApproverUserId: reminderRecipients[0] ?? null,
              reminderSentAt: now,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [
                approvalEscalationLogs.companyId,
                approvalEscalationLogs.entityType,
                approvalEscalationLogs.entityId,
                approvalEscalationLogs.cycleKey,
              ],
              set: {
                pendingApproverUserId: reminderRecipients[0] ?? null,
                reminderSentAt: now,
                updatedAt: now,
              },
              setWhere: and(
                isNull(approvalEscalationLogs.reminderSentAt),
                isNull(approvalEscalationLogs.escalatedAt),
              ),
            })
            .returning({ id: approvalEscalationLogs.id });

          if (claimed) {
            remindersSent++;
            for (const uid of reminderRecipients) {
              const bucket = reminderDigestByUser.get(uid) ?? [];
              bucket.push({
                entityType: c.entityType,
                entityId: c.entityId,
                summary,
                link: c.link,
              });
              reminderDigestByUser.set(uid, bucket);
            }
          }
        }

        // 2-business-day escalation: ONLY to eligible company-scoped supervisors (excluding submitter/contributors).
        if (age >= ESCALATE_AFTER_BUSINESS_DAYS && !existing?.escalatedAt) {
          const escalationRecipients = supervisors.filter((uid) => !c.excludedUserIds.has(uid));
          if (escalationRecipients.length > 0) {
            const primarySupervisor = escalationRecipients[0] ?? null;
            const [claimed] = await tx
              .insert(approvalEscalationLogs)
              .values({
                companyId,
                entityType: c.entityType,
                entityId: c.entityId,
                cycleKey: c.cycleKey,
                pendingApproverUserId: reminderRecipients[0] ?? c.assigneeUserId ?? null,
                reminderSentAt: existing?.reminderSentAt ?? null,
                escalatedAt: now,
                escalatedToUserId: primarySupervisor,
                updatedAt: now,
              })
              .onConflictDoUpdate({
                target: [
                  approvalEscalationLogs.companyId,
                  approvalEscalationLogs.entityType,
                  approvalEscalationLogs.entityId,
                  approvalEscalationLogs.cycleKey,
                ],
                set: {
                  escalatedAt: now,
                  escalatedToUserId: primarySupervisor,
                  updatedAt: now,
                },
                setWhere: isNull(approvalEscalationLogs.escalatedAt),
              })
              .returning({ id: approvalEscalationLogs.id });

            if (claimed) {
              escalationsSent++;
              for (const supervisorId of escalationRecipients) {
                const bucket = escalationDigestByUser.get(supervisorId) ?? [];
                bucket.push({
                  entityType: c.entityType,
                  entityId: c.entityId,
                  summary,
                  link: c.link,
                });
                escalationDigestByUser.set(supervisorId, bucket);
              }
            }
          }
        }
      }

      // Emit ONE reminder digest notification + outbox email per recipient for this run.
      for (const [recipientUserId, entries] of reminderDigestByUser.entries()) {
        const count = entries.length;
        const leadEntry = entries[0]!;
        const title =
          count === 1
            ? leadEntry.summary.slice(0, 160)
            : `${count} items awaiting your approval`;
        const message = entries
          .slice(0, 10)
          .map((e) => `• ${e.summary}`)
          .join('\n')
          .slice(0, 500);
        const dedupKey = `approval-reminder-digest:${companyId}:${recipientUserId}:${runBatchKey}`;

        await tx
          .insert(notifications)
          .values({
            companyId,
            recipientUserId,
            type: 'platform.approval_reminder',
            severity: 'info',
            title,
            message,
            link: count === 1 ? leadEntry.link : '/approvals',
            targetType: count === 1 ? leadEntry.entityType : 'approvals_inbox',
            targetId: count === 1 ? leadEntry.entityId : companyId,
            dedupKey,
          })
          .onConflictDoNothing();

        const recipientEmail = userContext.activeUsers.get(recipientUserId)?.email;
        if (recipientEmail) {
          await tx
            .insert(outboxJobs)
            .values({
              companyId,
              type: 'platform.approval_digest_email',
              dedupKey,
              payload: {
                kind: 'reminder',
                recipientEmail,
                subject: title,
                lines: entries.map((e) => e.summary),
              },
              dueAt: now,
            })
            .onConflictDoNothing();
        }
      }

      // Emit ONE escalation digest notification + outbox email per supervisor for this run.
      for (const [supervisorId, entries] of escalationDigestByUser.entries()) {
        const count = entries.length;
        const leadEntry = entries[0]!;
        const title =
          count === 1
            ? `Escalated: ${leadEntry.summary}`.slice(0, 160)
            : `Escalated: ${count} approvals overdue (>= 2 business days)`;
        const message = entries
          .slice(0, 10)
          .map((e) => `• ${e.summary}`)
          .join('\n')
          .slice(0, 500);
        const dedupKey = `approval-escalation-digest:${companyId}:${supervisorId}:${runBatchKey}`;

        await tx
          .insert(notifications)
          .values({
            companyId,
            recipientUserId: supervisorId,
            type: 'platform.approval_escalation',
            severity: 'warning',
            title,
            message,
            link: count === 1 ? leadEntry.link : '/approvals',
            targetType: count === 1 ? leadEntry.entityType : 'approvals_inbox',
            targetId: count === 1 ? leadEntry.entityId : companyId,
            dedupKey,
          })
          .onConflictDoNothing();

        const supervisorEmail = userContext.activeUsers.get(supervisorId)?.email;
        if (supervisorEmail) {
          await tx
            .insert(outboxJobs)
            .values({
              companyId,
              type: 'platform.approval_digest_email',
              dedupKey,
              payload: {
                kind: 'escalation',
                recipientEmail: supervisorEmail,
                subject: title,
                lines: entries.map((e) => e.summary),
              },
              dueAt: now,
            })
            .onConflictDoNothing();
        }
      }
    });
  }

  return { remindersSent, escalationsSent };
}
