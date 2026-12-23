import { and, asc, count, desc, eq, gte, ilike, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { activeCompanyProfile } from '../../config/profiles/index.js';
import {
  resolveCompanyQuotationSettings,
  type CompanyQuotationSettings,
} from '../../core/documents/quotationSettings.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { db, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  amcContracts,
  amcServiceTickets,
  amcVisits,
} from '../../infrastructure/database/schema/amc.js';
import { customers } from '../../infrastructure/database/schema/crm.js';
import { designJobs, quotationRevisions } from '../../infrastructure/database/schema/engineering.js';
import { rolePermissions, roles, userRoleAssignments } from '../../infrastructure/database/schema/authorization.js';
import { taskReassignmentLogs, users } from '../../infrastructure/database/schema/identity.js';
import { branches, companies } from '../../infrastructure/database/schema/organizations.js';
import {
  companyCommercialSettings,
  companyHolidays,
  type CompanyBankDetails,
} from '../../infrastructure/database/schema/platform.js';
import {
  DEFAULT_HOLIDAY_YEARS,
  seedDefaultCompanyHolidaysInTx,
  type HolidayType,
} from '../platform/defaultHolidays.js';
import { auditEvents, outboxJobs } from '../../infrastructure/database/schema/shared.js';
import {
  processBrandingImageToWebp,
  type BrandingImageKind,
} from '../../infrastructure/storage/imageProcessor.js';
import {
  commitStagedFileToFlat,
  removePrivateFile,
  resolveStagedFile,
} from '../../infrastructure/storage/localFileStorage.js';
import { hasCompanyPermission, hasPermission } from '../auth/auth.middleware.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { isCompanyManagementOrAdmin } from '../platform/auditWriter.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { buildMonthlyOverrideReport } from '../platform/overrideReport.js';
import { createAdminRepository } from './admin.repository.js';

export class AdminOpsService {
  async inspectExtendedWorkload(
    companyId: string,
    employeeId: string,
    executor: DatabaseExecutor = db,
  ) {
    const repo = createAdminRepository(executor);
    const base = await repo.getEmployeeWorkload(companyId, employeeId);

    const [activeAmcManaged, activeAmcTech, scheduledVisits, activeTickets] = await Promise.all([
      executor
        .select({
          id: amcContracts.id,
          amcNumber: amcContracts.amcNumber,
          status: amcContracts.status,
          customerName: customers.displayName,
        })
        .from(amcContracts)
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .where(
          and(
            eq(amcContracts.companyId, companyId),
            eq(amcContracts.assignedManagerUserId, employeeId),
            inArray(amcContracts.status, ['draft', 'active']),
          ),
        ),
      executor
        .select({
          id: amcContracts.id,
          amcNumber: amcContracts.amcNumber,
          status: amcContracts.status,
          customerName: customers.displayName,
        })
        .from(amcContracts)
        .innerJoin(customers, eq(customers.id, amcContracts.customerId))
        .where(
          and(
            eq(amcContracts.companyId, companyId),
            eq(amcContracts.defaultTechnicianUserId, employeeId),
            inArray(amcContracts.status, ['draft', 'active']),
          ),
        ),
      executor
        .select({
          id: amcVisits.id,
          visitNumber: amcVisits.visitNumber,
          amcContractId: amcVisits.amcContractId,
          scheduledDate: amcVisits.scheduledDate,
          status: amcVisits.status,
        })
        .from(amcVisits)
        .where(
          and(
            eq(amcVisits.companyId, companyId),
            eq(amcVisits.assignedTechnicianUserId, employeeId),
            inArray(amcVisits.status, ['scheduled', 'in_progress']),
          ),
        ),
      executor
        .select({
          id: amcServiceTickets.id,
          ticketNumber: amcServiceTickets.ticketNumber,
          amcContractId: amcServiceTickets.amcContractId,
          priority: amcServiceTickets.priority,
          status: amcServiceTickets.status,
        })
        .from(amcServiceTickets)
        .where(
          and(
            eq(amcServiceTickets.companyId, companyId),
            eq(amcServiceTickets.assignedTechnicianUserId, employeeId),
            inArray(amcServiceTickets.status, ['open', 'assigned', 'in_progress']),
          ),
        ),
    ]);

    return {
      ...base,
      amcContractsManaged: activeAmcManaged,
      amcContractsDefaultTech: activeAmcTech,
      amcVisits: scheduledVisits,
      amcTickets: activeTickets,
    };
  }

  async deactivateEmployeeWithHandover(
    principal: AuthenticatedPrincipal,
    userId: string,
    input: {
      rowVersion: number;
      reason: string;
      reassignToUserId?: string;
      forceUnassign?: boolean;
    },
    requestId: string,
  ) {
    if (userId === principal.userId) {
      throw new ConflictError('You cannot disable your own signed-in administrator account.');
    }

    if (input.reassignToUserId === userId) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Choose a different active employee to receive reassigned workload.',
        422,
      );
    }

    if (input.forceUnassign && !isAdministrator(principal)) {
      throw new ForbiddenError('Only a System Administrator may force-unassign active workload.');
    }

    return db.transaction(async (tx) => {
      const repo = createAdminRepository(tx);
      const existing = await repo.findUser(principal.companyId, userId);
      if (!existing) throw new NotFoundError('Employee account was not found.');

      const now = new Date();
      if (await repo.userHasPermission(principal.companyId, userId, 'system.access.all', now)) {
        const [activeAdmins] = await tx
          .select({ v: sql<number>`count(distinct ${users.id})::int` })
          .from(users)
          .innerJoin(userRoleAssignments, eq(userRoleAssignments.userId, users.id))
          .innerJoin(roles, eq(roles.id, userRoleAssignments.roleId))
          .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
          .where(
            and(
              eq(users.companyId, principal.companyId),
              eq(users.status, 'active'),
              eq(roles.companyId, principal.companyId),
              eq(roles.isActive, true),
              eq(rolePermissions.permissionCode, 'system.access.all'),
            ),
          );
        if (Number(activeAdmins?.v ?? 0) <= 1 && existing.status === 'active') {
          throw new ConflictError('At least one active company administrator must remain.');
        }
        if (existing.status === 'active' && userId !== principal.userId) {
          await assertAdminDualApprovalInTx(tx, {
            companyId: principal.companyId,
            initiatorUserId: principal.userId,
            entityType: 'user',
            entityId: userId,
            action: 'identity.admin_user_disabled',
            requireUnconditional: true,
            payload: { userId, rowVersion: input.rowVersion },
            reason: input.reason,
            requestId,
            now,
          });
        }
      }

      const workload = await this.inspectExtendedWorkload(principal.companyId, userId);
      const totalActiveItems =
        workload.leads.length +
        workload.reminders.length +
        workload.designHeadJobs.length +
        workload.designEngineerJobs.length +
        workload.boqReviews.length +
        workload.amcContractsManaged.length +
        workload.amcContractsDefaultTech.length +
        workload.amcVisits.length +
        workload.amcTickets.length;

      if (totalActiveItems > 0 && !input.reassignToUserId && !input.forceUnassign) {
        throw new ConflictError(
          `Employee has ${totalActiveItems} active workload item(s) across CRM, Engineering, or AMC. Select a handover employee before disabling this account.`,
          {
            code: 'ACTIVE_WORKLOAD_REQUIRES_HANDOVER',
            counts: {
              leads: workload.leads.length,
              reminders: workload.reminders.length,
              designHeadJobs: workload.designHeadJobs.length,
              designEngineerJobs: workload.designEngineerJobs.length,
              boqReviews: workload.boqReviews.length,
              amcContractsManaged: workload.amcContractsManaged.length,
              amcContractsDefaultTech: workload.amcContractsDefaultTech.length,
              amcVisits: workload.amcVisits.length,
              amcTickets: workload.amcTickets.length,
            },
            workload,
          },
        );
      }

      if (
        totalActiveItems > 0 &&
        !input.reassignToUserId &&
        input.forceUnassign &&
        (workload.leads.length > 0 ||
          workload.reminders.length > 0 ||
          workload.designHeadJobs.length > 0 ||
          workload.amcContractsManaged.length > 0)
      ) {
        throw new ConflictError(
          'Owned Leads, Reminders, Design Head responsibilities, and Managed AMC Contracts require an active replacement assignee.',
          { code: 'NON_NULLABLE_WORKLOAD_REQUIRES_ASSIGNEE' },
        );
      }

      const logEntries: Array<typeof taskReassignmentLogs.$inferInsert> = [];
      let replacementName: string | null = null;

      if (totalActiveItems > 0 && input.reassignToUserId) {
        const replacement = await repo.findUser(principal.companyId, input.reassignToUserId);
        if (!replacement || replacement.status !== 'active') {
          throw new AppError(
            'VALIDATION_ERROR',
            'Replacement employee must be an active user in this company.',
            422,
          );
        }
        replacementName = replacement.name;
        const replacementIsAdmin = await repo.userHasPermission(
          principal.companyId,
          replacement.id,
          'system.access.all',
          now,
        );

        for (const lead of workload.leads) {
          await repo.reassignLeadOwner(
            principal.companyId,
            lead.id,
            replacement.id,
            now,
            principal.userId,
          );
          logEntries.push({
            companyId: principal.companyId,
            fromUserId: userId,
            toUserId: replacement.id,
            entityType: 'lead',
            entityId: lead.id,
            reason: `Offboarding: ${input.reason}`,
            reassignedByUserId: principal.userId,
          });
        }

        for (const reminder of workload.reminders) {
          await repo.reassignReminder(
            principal.companyId,
            reminder.id,
            reminder.ruleId,
            reminder.leadId,
            replacement.id,
            now,
          );
          logEntries.push({
            companyId: principal.companyId,
            fromUserId: userId,
            toUserId: replacement.id,
            entityType: 'reminder',
            entityId: reminder.id,
            reason: `Offboarding: ${input.reason}`,
            reassignedByUserId: principal.userId,
          });
        }

        for (const job of workload.designHeadJobs) {
          if (!replacementIsAdmin && job.designerUserId === replacement.id) {
            throw new ConflictError(
              `Cannot assign ${replacement.name} as Design Head on "${job.title}" because they are already its Design Engineer (non-admin self-approval restriction).`,
            );
          }
          await repo.reassignDesignHead(
            principal.companyId,
            job.id,
            replacement.id,
            now,
            principal.userId,
          );
          logEntries.push({
            companyId: principal.companyId,
            fromUserId: userId,
            toUserId: replacement.id,
            entityType: 'design_job_head',
            entityId: job.id,
            reason: `Offboarding: ${input.reason}`,
            reassignedByUserId: principal.userId,
          });
        }

        for (const job of workload.designEngineerJobs) {
          if (!replacementIsAdmin && job.designHeadUserId === replacement.id) {
            throw new ConflictError(
              `Cannot assign ${replacement.name} as Design Engineer on "${job.title}" because they are already its Design Head (non-admin self-approval restriction).`,
            );
          }
          // Preserves 2-day design clock & buffer extensions
          await repo.reassignDesignEngineer(
            principal.companyId,
            job.id,
            replacement.id,
            now,
            principal.userId,
          );
          logEntries.push({
            companyId: principal.companyId,
            fromUserId: userId,
            toUserId: replacement.id,
            entityType: 'design_job_engineer',
            entityId: job.id,
            reason: `Offboarding: ${input.reason}`,
            reassignedByUserId: principal.userId,
          });
        }

        for (const boq of workload.boqReviews) {
          const transferCosting =
            boq.costingUserId === userId && ['submitted', 'costing'].includes(boq.status);
          const transferPurchaseHead =
            boq.purchaseHeadUserId === userId &&
            ['submitted', 'costing', 'purchase_review'].includes(boq.status);
          const transferAdminApprover =
            boq.adminApproverUserId === userId &&
            ['submitted', 'costing', 'purchase_review', 'admin_review'].includes(boq.status);
          if (!transferCosting && !transferPurchaseHead && !transferAdminApprover) continue;

          if (!replacementIsAdmin && (transferPurchaseHead || transferAdminApprover)) {
            const isContributor =
              boq.createdByUserId === replacement.id ||
              boq.submittedByUserId === replacement.id ||
              (await repo.hasBoqContributor(principal.companyId, boq.id, replacement.id));
            if (isContributor) {
              throw new ConflictError(
                `Cannot transfer BOQ review on "${boq.jobTitle}" R${boq.revisionNumber} to ${replacement.name} because they contributed to it.`,
              );
            }
          }

          await repo.reassignBoqRole(
            principal.companyId,
            boq.id,
            userId,
            replacement.id,
            {
              costing: transferCosting,
              purchaseHead: transferPurchaseHead,
              adminApprover: transferAdminApprover,
            },
            now,
          );
          logEntries.push({
            companyId: principal.companyId,
            fromUserId: userId,
            toUserId: replacement.id,
            entityType: 'boq_review',
            entityId: boq.id,
            reason: `Offboarding: ${input.reason}`,
            reassignedByUserId: principal.userId,
          });
        }

        for (const amc of workload.amcContractsManaged) {
          await tx
            .update(amcContracts)
            .set({ assignedManagerUserId: replacement.id, updatedAt: now })
            .where(and(eq(amcContracts.companyId, principal.companyId), eq(amcContracts.id, amc.id)));
          logEntries.push({
            companyId: principal.companyId,
            fromUserId: userId,
            toUserId: replacement.id,
            entityType: 'amc_contract_manager',
            entityId: amc.id,
            reason: `Offboarding: ${input.reason}`,
            reassignedByUserId: principal.userId,
          });
        }

        for (const amc of workload.amcContractsDefaultTech) {
          await tx
            .update(amcContracts)
            .set({ defaultTechnicianUserId: replacement.id, updatedAt: now })
            .where(and(eq(amcContracts.companyId, principal.companyId), eq(amcContracts.id, amc.id)));
        }

        for (const visit of workload.amcVisits) {
          await tx
            .update(amcVisits)
            .set({ assignedTechnicianUserId: replacement.id, updatedAt: now })
            .where(and(eq(amcVisits.companyId, principal.companyId), eq(amcVisits.id, visit.id)));
          logEntries.push({
            companyId: principal.companyId,
            fromUserId: userId,
            toUserId: replacement.id,
            entityType: 'amc_visit',
            entityId: visit.id,
            reason: `Offboarding: ${input.reason}`,
            reassignedByUserId: principal.userId,
          });
        }

        for (const ticket of workload.amcTickets) {
          await tx
            .update(amcServiceTickets)
            .set({ assignedTechnicianUserId: replacement.id, updatedAt: now })
            .where(
              and(
                eq(amcServiceTickets.companyId, principal.companyId),
                eq(amcServiceTickets.id, ticket.id),
              ),
            );
          logEntries.push({
            companyId: principal.companyId,
            fromUserId: userId,
            toUserId: replacement.id,
            entityType: 'amc_ticket',
            entityId: ticket.id,
            reason: `Offboarding: ${input.reason}`,
            reassignedByUserId: principal.userId,
          });
        }
      } else if (input.forceUnassign) {
        if (workload.designEngineerJobs.length > 0) {
          await tx
            .update(designJobs)
            .set({ designerUserId: null, updatedByUserId: principal.userId, updatedAt: now })
            .where(
              and(
                eq(designJobs.companyId, principal.companyId),
                inArray(
                  designJobs.id,
                  workload.designEngineerJobs.map((j) => j.id),
                ),
              ),
            );
        }
        if (workload.amcContractsDefaultTech.length > 0) {
          await tx
            .update(amcContracts)
            .set({ defaultTechnicianUserId: null, updatedAt: now })
            .where(
              and(
                eq(amcContracts.companyId, principal.companyId),
                eq(amcContracts.defaultTechnicianUserId, userId),
              ),
            );
        }
        if (workload.amcVisits.length > 0) {
          await tx
            .update(amcVisits)
            .set({ assignedTechnicianUserId: null, updatedAt: now })
            .where(
              and(
                eq(amcVisits.companyId, principal.companyId),
                eq(amcVisits.assignedTechnicianUserId, userId),
                inArray(amcVisits.status, ['scheduled', 'in_progress']),
              ),
            );
        }
        if (workload.amcTickets.length > 0) {
          await tx
            .update(amcServiceTickets)
            .set({ assignedTechnicianUserId: null, updatedAt: now })
            .where(
              and(
                eq(amcServiceTickets.companyId, principal.companyId),
                eq(amcServiceTickets.assignedTechnicianUserId, userId),
                inArray(amcServiceTickets.status, ['open', 'assigned', 'in_progress']),
              ),
            );
        }
      }

      if (logEntries.length > 0) {
        await repo.insertReassignmentLogs(logEntries);
      }

      const [disabledUser] = await tx
        .update(users)
        .set({
          status: 'disabled',
          disabledAt: now,
          disabledReason: input.reason,
          isOnLeave: false,
          coveringEmployeeId: null,
          accessVersion: sql`${users.accessVersion} + 1`,
          rowVersion: sql`${users.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(users.companyId, principal.companyId),
            eq(users.id, userId),
            eq(users.rowVersion, input.rowVersion),
          ),
        )
        .returning();

      if (!disabledUser) {
        throw new ConflictError('The employee was changed by another request. Refresh and try again.');
      }

      const authRepo = createAuthRepository(tx);
      await authRepo.revokeUserSessions(userId, now, 'user_disabled');
      await authRepo.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.user_disabled',
        targetType: 'user',
        targetId: userId,
        requestId,
        metadata: {
          reason: input.reason,
          reassignToUserId: input.reassignToUserId ?? null,
          replacementName,
          forceUnassign: Boolean(input.forceUnassign),
          reassignedItemsCount: logEntries.length,
        },
      });

      if (input.reassignToUserId && logEntries.length > 0) {
        await createNotificationRepository(tx).create({
          companyId: principal.companyId,
          recipientUserId: input.reassignToUserId,
          type: 'identity.offboarding_handover',
          severity: 'info',
          title: `Offboarding handover from ${existing.name}`,
          message: `${logEntries.length} active item(s) reassigned upon account offboarding: ${input.reason}`,
          link: '/crm/leads',
          targetType: 'user',
          targetId: userId,
          dedupKey: `offboard-handover:${userId}:${disabledUser.rowVersion}`,
        });
      }

      return { user: disabledUser, reassignedCount: logEntries.length };
    });
  }

  // ---- Branches CRUD ----
  async listBranches(companyId: string, includeInactive = false) {
    const rows = await db
      .select()
      .from(branches)
      .where(
        includeInactive
          ? eq(branches.companyId, companyId)
          : and(eq(branches.companyId, companyId), eq(branches.isActive, true)),
      )
      .orderBy(branches.code);
    return rows;
  }

  async createBranch(
    principal: AuthenticatedPrincipal,
    input: { code: string; name: string },
    requestId: string,
  ) {
    return db.transaction(async (tx) => {
      const [dup] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.companyId, principal.companyId), eq(branches.code, input.code)))
        .limit(1);
      if (dup) {
        throw new ConflictError(`Branch code "${input.code}" already exists.`);
      }

      const [created] = await tx
        .insert(branches)
        .values({
          companyId: principal.companyId,
          code: input.code,
          name: input.name,
          isActive: true,
        })
        .returning();

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'admin.branch.created',
        targetType: 'branch',
        targetId: created!.id,
        requestId,
        metadata: { code: created!.code, name: created!.name },
      });

      return created!;
    });
  }

  async updateBranch(
    principal: AuthenticatedPrincipal,
    branchId: string,
    input: { expectedVersion: number; code?: string; name?: string; isActive?: boolean },
    requestId: string,
  ) {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(branches)
        .where(and(eq(branches.companyId, principal.companyId), eq(branches.id, branchId)))
        .limit(1);
      if (!current) throw new NotFoundError('Branch not found.');

      if (input.isActive === false && current.isActive) {
        const [activeCount] = await tx
          .select({ v: count() })
          .from(branches)
          .where(and(eq(branches.companyId, principal.companyId), eq(branches.isActive, true)));
        if (Number(activeCount?.v ?? 0) <= 1) {
          throw new ConflictError('Cannot deactivate the last active company branch.');
        }
      }

      if (input.code && input.code !== current.code) {
        const [dup] = await tx
          .select({ id: branches.id })
          .from(branches)
          .where(
            and(
              eq(branches.companyId, principal.companyId),
              eq(branches.code, input.code),
              ne(branches.id, branchId),
            ),
          )
          .limit(1);
        if (dup) throw new ConflictError(`Branch code "${input.code}" is already in use.`);
      }

      const now = new Date();
      const [updated] = await tx
        .update(branches)
        .set({
          code: input.code ?? current.code,
          name: input.name ?? current.name,
          isActive: input.isActive ?? current.isActive,
          rowVersion: sql`${branches.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(branches.companyId, principal.companyId),
            eq(branches.id, branchId),
            eq(branches.rowVersion, input.expectedVersion),
          ),
        )
        .returning();

      if (!updated) {
        throw new ConflictError('Branch was modified by another request. Refresh and retry.');
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'admin.branch.updated',
        targetType: 'branch',
        targetId: branchId,
        requestId,
        metadata: {
          code: updated.code,
          name: updated.name,
          isActive: updated.isActive,
        },
      });

      return updated;
    });
  }

  // ---- Audit Logs Viewer ----
  async listAuditLogs(
    companyId: string,
    input: {
      actorUserId?: string;
      targetType?: string | null;
      action?: string | null;
      administratorOverrideOnly?: boolean;
      fromDate?: string;
      toDate?: string;
      search?: string | null;
      page: number;
      pageSize: number;
    },
  ) {
    const conditions = [eq(auditEvents.companyId, companyId)];
    if (input.actorUserId) conditions.push(eq(auditEvents.actorUserId, input.actorUserId));
    if (input.targetType) conditions.push(eq(auditEvents.targetType, input.targetType));
    if (input.action) conditions.push(ilike(auditEvents.action, `%${input.action}%`));
    if (input.administratorOverrideOnly) {
      conditions.push(sql`(${auditEvents.metadata}->>'administratorOverride') = 'true'`);
    }
    if (input.fromDate) {
      conditions.push(gte(auditEvents.occurredAt, new Date(`${input.fromDate}T00:00:00.000Z`)));
    }
    if (input.toDate) {
      conditions.push(lte(auditEvents.occurredAt, new Date(`${input.toDate}T23:59:59.999Z`)));
    }
    if (input.search) {
      const p = `%${input.search}%`;
      conditions.push(
        or(
          ilike(auditEvents.action, p),
          ilike(auditEvents.targetType, p),
          sql`${auditEvents.targetId}::text ilike ${p}`,
          sql`${auditEvents.metadata}::text ilike ${p}`,
        )!,
      );
    }

    const whereClause = and(...conditions);
    const offset = (input.page - 1) * input.pageSize;

    const [rows, totals] = await Promise.all([
      db
        .select({
          id: auditEvents.id,
          actorUserId: auditEvents.actorUserId,
          actorName: users.name,
          actorEmail: users.email,
          action: auditEvents.action,
          targetType: auditEvents.targetType,
          targetId: auditEvents.targetId,
          requestId: auditEvents.requestId,
          metadata: auditEvents.metadata,
          occurredAt: auditEvents.occurredAt,
        })
        .from(auditEvents)
        .leftJoin(users, eq(users.id, auditEvents.actorUserId))
        .where(whereClause)
        .orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id))
        .limit(input.pageSize)
        .offset(offset),
      db
        .select({ v: count() })
        .from(auditEvents)
        .where(whereClause),
    ]);

    return {
      items: rows,
      total: Number(totals[0]?.v ?? 0),
      page: input.page,
      pageSize: input.pageSize,
    };
  }

  async getMonthlyOverrideReport(
    principal: AuthenticatedPrincipal,
    query: { month?: string },
  ) {
    const allowed =
      isAdministrator(principal) ||
      (await isCompanyManagementOrAdmin(db, principal.companyId, principal.userId));
    if (!allowed) {
      throw new ForbiddenError(
        'Only company-scoped Management or System Administrator users may access override governance reports.',
      );
    }
    return buildMonthlyOverrideReport(db, principal.companyId, query.month);
  }

  // ---- Background Worker Outbox Jobs UI ----
  async listOutboxJobs(
    companyId: string,
    input: {
      status: 'all' | 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
      type?: string | null;
      search?: string | null;
      page: number;
      pageSize: number;
    },
  ) {
    const conditions = [eq(outboxJobs.companyId, companyId)];
    if (input.status !== 'all') {
      conditions.push(eq(outboxJobs.status, input.status));
    }
    if (input.type) {
      conditions.push(ilike(outboxJobs.type, `%${input.type}%`));
    }
    if (input.search) {
      const p = `%${input.search}%`;
      conditions.push(
        or(
          ilike(outboxJobs.type, p),
          ilike(outboxJobs.dedupKey, p),
          ilike(outboxJobs.lastError, p),
        )!,
      );
    }

    const whereClause = and(...conditions);
    const offset = (input.page - 1) * input.pageSize;

    const [rows, totals, summaryRows] = await Promise.all([
      db
        .select({
          id: outboxJobs.id,
          type: outboxJobs.type,
          status: outboxJobs.status,
          attempts: outboxJobs.attempts,
          maxAttempts: outboxJobs.maxAttempts,
          dueAt: outboxJobs.dueAt,
          completedAt: outboxJobs.completedAt,
          lastError: outboxJobs.lastError,
          dedupKey: outboxJobs.dedupKey,
          createdAt: outboxJobs.createdAt,
          updatedAt: outboxJobs.updatedAt,
        })
        .from(outboxJobs)
        .where(whereClause)
        .orderBy(desc(outboxJobs.updatedAt), desc(outboxJobs.createdAt))
        .limit(input.pageSize)
        .offset(offset),
      db.select({ v: count() }).from(outboxJobs).where(whereClause),
      db
        .select({
          status: outboxJobs.status,
          cnt: sql<number>`count(*)::int`,
        })
        .from(outboxJobs)
        .where(eq(outboxJobs.companyId, companyId))
        .groupBy(outboxJobs.status),
    ]);

    const summary = { pending: 0, processing: 0, failed: 0, completed: 0, cancelled: 0 };
    for (const s of summaryRows) {
      if (s.status in summary) {
        summary[s.status as keyof typeof summary] = Number(s.cnt ?? 0);
      }
    }

    return {
      items: rows,
      total: Number(totals[0]?.v ?? 0),
      summary,
      page: input.page,
      pageSize: input.pageSize,
    };
  }

  async retryOutboxJob(
    principal: AuthenticatedPrincipal,
    jobId: string,
    requestId: string,
  ) {
    if (
      !hasCompanyPermission(principal, 'system.access.all') &&
      !hasPermission(principal, 'configuration.manage')
    ) {
      throw new ForbiddenError('Configuration or administrator access is required to retry failed jobs.');
    }

    return db.transaction(async (tx) => {
      const now = new Date();
      const [existing] = await tx
        .select()
        .from(outboxJobs)
        .where(and(eq(outboxJobs.companyId, principal.companyId), eq(outboxJobs.id, jobId)))
        .limit(1);
      if (!existing) throw new NotFoundError('Background job not found.');
      if (!['failed', 'cancelled'].includes(existing.status)) {
        throw new ConflictError(`Only failed or cancelled jobs can be retried (current status: ${existing.status}).`);
      }

      const [updated] = await tx
        .update(outboxJobs)
        .set({
          status: 'pending',
          attempts: 0,
          dueAt: now,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: null,
          updatedAt: now,
        })
        .where(and(eq(outboxJobs.companyId, principal.companyId), eq(outboxJobs.id, jobId)))
        .returning();

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'admin.outbox_job.retried',
        targetType: 'outbox_job',
        targetId: jobId,
        requestId,
        metadata: { type: existing.type, previousStatus: existing.status },
      });

      return updated!;
    });
  }

  // ---- Company Commercial Settings & Logo ----
  async getCompanyCommercialSettings(companyId: string) {
    const [existing] = await db
      .select()
      .from(companyCommercialSettings)
      .where(eq(companyCommercialSettings.companyId, companyId))
      .limit(1);
    if (existing) return existing;

    const [company] = await db
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);

    const [created] = await db
      .insert(companyCommercialSettings)
      .values({
        companyId,
        legalName: company?.name ?? activeCompanyProfile.defaults.defaultLegalName,
        tradeName: company?.name ?? activeCompanyProfile.defaults.defaultTradeName,
        documentNumberPrefix: activeCompanyProfile.defaults.defaultDocumentPrefix,
      })
      .onConflictDoNothing()
      .returning();

    if (created) return created;
    const [reloaded] = await db
      .select()
      .from(companyCommercialSettings)
      .where(eq(companyCommercialSettings.companyId, companyId))
      .limit(1);
    return reloaded!;
  }

  async updateCompanyCommercialSettings(
    principal: AuthenticatedPrincipal,
    input: {
      expectedVersion: number;
      legalName: string | null;
      tradeName: string | null;
      tagline: string | null;
      addressLine: string | null;
      gstin: string | null;
      pan: string | null;
      contactPhone: string | null;
      contactEmail: string | null;
      bankAccountDetailsJson: CompanyBankDetails;
      isProductionCommercialEnabled: boolean;
      documentNumberPrefix: string;
      defaultSupervisorUserId?: string | null;
      adminOverrideDualApprovalThreshold?: string | null;
    },
    requestId: string,
  ) {
    await this.getCompanyCommercialSettings(principal.companyId);

    return db.transaction(async (tx) => {
      if (input.defaultSupervisorUserId) {
        const [sup] = await tx
          .select({ id: users.id, status: users.status })
          .from(users)
          .where(
            and(
              eq(users.companyId, principal.companyId),
              eq(users.id, input.defaultSupervisorUserId),
            ),
          )
          .limit(1);
        if (!sup || sup.status !== 'active') {
          throw new AppError('VALIDATION_ERROR', 'Default escalation supervisor must be an active user.', 422);
        }
      }

      const [previous] = await tx
        .select()
        .from(companyCommercialSettings)
        .where(eq(companyCommercialSettings.companyId, principal.companyId))
        .limit(1);

      const now = new Date();
      const [updated] = await tx
        .update(companyCommercialSettings)
        .set({
          legalName: input.legalName,
          tradeName: input.tradeName,
          tagline: input.tagline,
          addressLine: input.addressLine,
          gstin: input.gstin,
          pan: input.pan,
          contactPhone: input.contactPhone,
          contactEmail: input.contactEmail,
          bankAccountDetailsJson: input.bankAccountDetailsJson,
          isProductionCommercialEnabled: input.isProductionCommercialEnabled,
          documentNumberPrefix: input.documentNumberPrefix,
          defaultSupervisorUserId:
            input.defaultSupervisorUserId === undefined
              ? previous?.defaultSupervisorUserId ?? null
              : input.defaultSupervisorUserId,
          adminOverrideDualApprovalThreshold:
            input.adminOverrideDualApprovalThreshold === undefined
              ? previous?.adminOverrideDualApprovalThreshold ??
                activeCompanyProfile.defaults.defaultAdminOverrideDualApprovalThreshold
              : input.adminOverrideDualApprovalThreshold,
          rowVersion: sql`${companyCommercialSettings.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(companyCommercialSettings.companyId, principal.companyId),
            eq(companyCommercialSettings.rowVersion, input.expectedVersion),
          ),
        )
        .returning();

      if (!updated) {
        throw new ConflictError('Company settings changed concurrently. Refresh and retry.');
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'admin.company_commercial_settings.updated',
        targetType: 'company_commercial_settings',
        targetId: updated.id,
        requestId,
        metadata: {
          isProductionCommercialEnabled: updated.isProductionCommercialEnabled,
          documentNumberPrefix: updated.documentNumberPrefix,
          gstinSet: Boolean(updated.gstin),
          defaultSupervisorUserId: updated.defaultSupervisorUserId,
          adminOverrideDualApprovalThreshold: updated.adminOverrideDualApprovalThreshold,
          previousAdminOverrideDualApprovalThreshold: previous?.adminOverrideDualApprovalThreshold ?? null,
        },
      });

      return updated;
    });
  }

  async uploadCompanyLogo(
    principal: AuthenticatedPrincipal,
    storageName: string,
    requestId: string,
  ) {
    const { settings } = await this.uploadCompanyBrandingImage(
      principal,
      'logo',
      storageName,
      requestId,
    );
    return settings;
  }

  private getSlotStorageName(
    settings: typeof companyCommercialSettings.$inferSelect,
    slot: BrandingImageKind,
  ): string | null {
    const map: Record<BrandingImageKind, string | null> = {
      full_letterhead: settings.fullLetterheadStorageName ?? null,
      full_footer: settings.fullFooterStorageName ?? null,
      brochure_page: settings.brochureStorageName ?? null,
      logo: settings.logoStorageName ?? null,
      signature: settings.signatureStorageName ?? null,
      stamp: settings.stampStorageName ?? null,
    };
    return map[slot];
  }

  private buildSlotSetPayload(
    slot: BrandingImageKind,
    storageName: string | null,
  ): Partial<typeof companyCommercialSettings.$inferInsert> {
    const map: Record<BrandingImageKind, Partial<typeof companyCommercialSettings.$inferInsert>> = {
      full_letterhead: { fullLetterheadStorageName: storageName },
      full_footer: { fullFooterStorageName: storageName },
      brochure_page: { brochureStorageName: storageName },
      logo: { logoStorageName: storageName },
      signature: { signatureStorageName: storageName },
      stamp: { stampStorageName: storageName },
    };
    return map[slot];
  }

  private toDocumentBrandingDto(settings: typeof companyCommercialSettings.$inferSelect) {
    return {
      expectedVersion: settings.rowVersion,
      hasFullLetterhead: Boolean(settings.fullLetterheadStorageName),
      hasFullFooter: Boolean(settings.fullFooterStorageName),
      hasBrochurePage: Boolean(settings.brochureStorageName),
      hasLogo: Boolean(settings.logoStorageName),
      hasSignature: Boolean(settings.signatureStorageName),
      hasStamp: Boolean(settings.stampStorageName),
      fullLetterheadStorageName: settings.fullLetterheadStorageName ?? null,
      fullFooterStorageName: settings.fullFooterStorageName ?? null,
      brochureStorageName: settings.brochureStorageName ?? null,
      logoStorageName: settings.logoStorageName ?? null,
      signatureStorageName: settings.signatureStorageName ?? null,
      stampStorageName: settings.stampStorageName ?? null,
      quotationSettings: resolveCompanyQuotationSettings(
        {
          ...(settings.quotationSettingsJsonb && typeof settings.quotationSettingsJsonb === 'object'
            ? settings.quotationSettingsJsonb
            : {}),
          defaultMarkupBasis: settings.defaultMarkupBasis,
        },
        {
          hasFullLetterhead: Boolean(settings.fullLetterheadStorageName),
          hasBrochure: Boolean(settings.brochureStorageName),
        },
      ),
    };
  }

  private async isBrandingFileReferencedInIssuedSnapshots(
    companyId: string,
    storageName: string,
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: quotationRevisions.id })
      .from(quotationRevisions)
      .where(
        and(
          eq(quotationRevisions.companyId, companyId),
          sql`${quotationRevisions.pdfRenderSnapshotJsonb} is not null and (
            ${quotationRevisions.pdfRenderSnapshotJsonb}->>'fullLetterheadStorageName' = ${storageName} or
            ${quotationRevisions.pdfRenderSnapshotJsonb}->>'fullFooterStorageName' = ${storageName} or
            ${quotationRevisions.pdfRenderSnapshotJsonb}->>'brochureStorageName' = ${storageName} or
            ${quotationRevisions.pdfRenderSnapshotJsonb}->>'logoStorageName' = ${storageName} or
            ${quotationRevisions.pdfRenderSnapshotJsonb}->>'signatureStorageName' = ${storageName} or
            ${quotationRevisions.pdfRenderSnapshotJsonb}->>'stampStorageName' = ${storageName}
          )`,
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async getDocumentBrandingSettings(companyId: string) {
    const settings = await this.getCompanyCommercialSettings(companyId);
    return this.toDocumentBrandingDto(settings);
  }

  async updateDocumentBrandingSettings(
    principal: AuthenticatedPrincipal,
    input: Partial<CompanyQuotationSettings> &
      Pick<CompanyQuotationSettings, 'allowedParentPricingModes' | 'defaultParentPricingMode' | 'pdfColumns'> & {
        expectedVersion?: number;
      },
    requestId: string,
  ) {
    const current = await this.getCompanyCommercialSettings(principal.companyId);
    const nextMarkupBasis =
      input.defaultMarkupBasis ??
      (current.defaultMarkupBasis === 'supply_only' ? 'supply_only' : 'supply_and_labour');
    const normalized = resolveCompanyQuotationSettings(
      {
        allowedParentPricingModes: input.allowedParentPricingModes,
        defaultParentPricingMode: input.defaultParentPricingMode,
        defaultMarkupBasis: nextMarkupBasis,
        defaultPdfTemplate: input.defaultPdfTemplate,
        sectionBandColor: input.sectionBandColor,
        subSectionBandColor: input.subSectionBandColor,
        totalRowColor: input.totalRowColor,
        headerMode: input.headerMode,
        showFooterBanner: input.showFooterBanner,
        showSummaryCover: input.showSummaryCover,
        showBrochurePage: input.showBrochurePage,
        brochurePlacement: input.brochurePlacement,
        repeatLetterheadMode: input.repeatLetterheadMode,
        repeatMetaBoxMode: input.repeatMetaBoxMode,
        termsPlacement: input.termsPlacement,
        titles: input.titles,
        labels: input.labels,
        pdfColumns: input.pdfColumns,
      },
      {
        hasFullLetterhead: Boolean(current.fullLetterheadStorageName),
        hasBrochure: Boolean(current.brochureStorageName),
      },
    );

    return db.transaction(async (tx) => {
      const whereClause =
        input.expectedVersion !== undefined
          ? and(
              eq(companyCommercialSettings.companyId, principal.companyId),
              eq(companyCommercialSettings.rowVersion, input.expectedVersion),
            )
          : eq(companyCommercialSettings.companyId, principal.companyId);

      const [updated] = await tx
        .update(companyCommercialSettings)
        .set({
          quotationSettingsJsonb: normalized,
          defaultMarkupBasis: nextMarkupBasis,
          rowVersion: sql`${companyCommercialSettings.rowVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(whereClause)
        .returning();

      if (!updated) {
        throw new ConflictError('Document branding settings changed concurrently. Refresh and retry.');
      }

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'admin.company_document_settings_updated',
        targetType: 'company_commercial_settings',
        targetId: updated.id,
        requestId,
        metadata: {
          allowedParentPricingModes: normalized.allowedParentPricingModes,
          defaultParentPricingMode: normalized.defaultParentPricingMode,
          defaultMarkupBasis: nextMarkupBasis,
          defaultPdfTemplate: normalized.defaultPdfTemplate,
          sectionBandColor: normalized.sectionBandColor,
          subSectionBandColor: normalized.subSectionBandColor,
          totalRowColor: normalized.totalRowColor,
          headerMode: normalized.headerMode,
          showFooterBanner: normalized.showFooterBanner,
          showSummaryCover: normalized.showSummaryCover,
          showBrochurePage: normalized.showBrochurePage,
          brochurePlacement: normalized.brochurePlacement,
          repeatLetterheadMode: normalized.repeatLetterheadMode,
          repeatMetaBoxMode: normalized.repeatMetaBoxMode,
          termsPlacement: normalized.termsPlacement,
          titles: normalized.titles,
          labels: normalized.labels,
          pdfColumns: normalized.pdfColumns,
        },
      });

      return this.toDocumentBrandingDto(updated);
    });
  }

  async uploadCompanyBrandingImage(
    principal: AuthenticatedPrincipal,
    slot: BrandingImageKind,
    rawStagedFilename: string,
    requestId: string,
  ) {
    const current = await this.getCompanyCommercialSettings(principal.companyId);
    const oldStorageName = this.getSlotStorageName(current, slot);

    const rawStagedPath = resolveStagedFile(rawStagedFilename);
    const processed = await processBrandingImageToWebp(rawStagedPath, slot);
    const committedName = await commitStagedFileToFlat(processed.stagedFilename);

    try {
      const now = new Date();
      const setPayload = this.buildSlotSetPayload(slot, committedName);

      const [updated] = await db
        .update(companyCommercialSettings)
        .set({
          ...setPayload,
          rowVersion: sql`${companyCommercialSettings.rowVersion} + 1`,
          updatedAt: now,
        })
        .where(eq(companyCommercialSettings.companyId, principal.companyId))
        .returning();

      if (oldStorageName && oldStorageName !== committedName) {
        const keepForSnapshot = await this.isBrandingFileReferencedInIssuedSnapshots(
          principal.companyId,
          oldStorageName,
        );
        if (!keepForSnapshot) {
          await removePrivateFile(oldStorageName).catch(() => {});
        }
      }

      await createAuthRepository(db).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action:
          slot === 'logo'
            ? 'admin.company_commercial_settings.logo_updated'
            : 'admin.company_document_settings_updated',
        targetType: 'company_commercial_settings',
        targetId: updated!.id,
        requestId,
        metadata: {
          slot,
          storageName: committedName,
          format: 'webp',
          width: processed.width,
          height: processed.height,
          sizeBytes: processed.sizeBytes,
        },
      });

      return {
        settings: updated!,
        branding: this.toDocumentBrandingDto(updated!),
      };
    } catch (error) {
      await removePrivateFile(committedName).catch(() => undefined);
      throw error;
    }
  }

  async removeCompanyBrandingImage(
    principal: AuthenticatedPrincipal,
    slot: BrandingImageKind,
    requestId: string,
  ) {
    const current = await this.getCompanyCommercialSettings(principal.companyId);
    const oldStorageName = this.getSlotStorageName(current, slot);
    const setPayload = this.buildSlotSetPayload(slot, null);

    const [updated] = await db
      .update(companyCommercialSettings)
      .set({
        ...setPayload,
        rowVersion: sql`${companyCommercialSettings.rowVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(companyCommercialSettings.companyId, principal.companyId))
      .returning();

    if (oldStorageName) {
      const keepForSnapshot = await this.isBrandingFileReferencedInIssuedSnapshots(
        principal.companyId,
        oldStorageName,
      );
      if (!keepForSnapshot) {
        await removePrivateFile(oldStorageName).catch(() => {});
      }
    }

    await createAuthRepository(db).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: 'admin.company_document_settings_updated',
      targetType: 'company_commercial_settings',
      targetId: updated!.id,
      requestId,
      metadata: { slot, removed: true },
    });

    return this.toDocumentBrandingDto(updated!);
  }

  // ---- Company Holidays CRUD ----
  async listHolidays(
    companyId: string,
    input: { year?: number; includeInactive?: boolean } = {},
  ) {
    const conditions = [eq(companyHolidays.companyId, companyId)];
    if (!input.includeInactive) {
      conditions.push(eq(companyHolidays.isActive, true));
    }
    if (input.year !== undefined) {
      conditions.push(gte(companyHolidays.holidayDate, `${input.year}-01-01`));
      conditions.push(lte(companyHolidays.holidayDate, `${input.year}-12-31`));
    }

    const [items, yearRows] = await Promise.all([
      db
        .select()
        .from(companyHolidays)
        .where(and(...conditions))
        .orderBy(asc(companyHolidays.holidayDate)),
      db
        .select({ holidayDate: companyHolidays.holidayDate })
        .from(companyHolidays)
        .where(eq(companyHolidays.companyId, companyId)),
    ]);

    const yearSet = new Set<number>(DEFAULT_HOLIDAY_YEARS);
    for (const row of yearRows) {
      const y = Number(row.holidayDate.slice(0, 4));
      if (Number.isInteger(y) && y > 0) yearSet.add(y);
    }

    return {
      items,
      availableYears: [...yearSet].sort((a, b) => a - b),
      workWeekDays: [...activeCompanyProfile.workWeekDays],
    };
  }

  async createHoliday(
    principal: AuthenticatedPrincipal,
    input: {
      holidayDate: string;
      name: string;
      holidayType: HolidayType;
      notes?: string | null;
    },
    requestId: string,
  ) {
    return db.transaction(async (tx) => {
      const [dup] = await tx
        .select({ id: companyHolidays.id })
        .from(companyHolidays)
        .where(
          and(
            eq(companyHolidays.companyId, principal.companyId),
            eq(companyHolidays.holidayDate, input.holidayDate),
          ),
        )
        .limit(1);
      if (dup) {
        throw new AppError(
          'HOLIDAY_DATE_EXISTS',
          `A holiday already exists on ${input.holidayDate}.`,
          409,
        );
      }

      const [created] = await tx
        .insert(companyHolidays)
        .values({
          companyId: principal.companyId,
          holidayDate: input.holidayDate,
          name: input.name,
          holidayType: input.holidayType,
          isActive: true,
          notes: input.notes ?? null,
          createdByUserId: principal.userId,
          updatedByUserId: principal.userId,
        })
        .returning();

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'admin.holiday.created',
        targetType: 'company_holiday',
        targetId: created!.id,
        requestId,
        metadata: {
          holidayDate: created!.holidayDate,
          name: created!.name,
          holidayType: created!.holidayType,
        },
      });

      return created!;
    });
  }

  async updateHoliday(
    principal: AuthenticatedPrincipal,
    holidayId: string,
    input: {
      expectedVersion: number;
      holidayDate?: string;
      name?: string;
      holidayType?: HolidayType;
      notes?: string | null;
      isActive?: boolean;
    },
    requestId: string,
  ) {
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(companyHolidays)
        .where(
          and(
            eq(companyHolidays.companyId, principal.companyId),
            eq(companyHolidays.id, holidayId),
          ),
        )
        .limit(1);
      if (!current) {
        throw new NotFoundError('Holiday record not found.');
      }

      if (input.holidayDate && input.holidayDate !== current.holidayDate) {
        const [dup] = await tx
          .select({ id: companyHolidays.id })
          .from(companyHolidays)
          .where(
            and(
              eq(companyHolidays.companyId, principal.companyId),
              eq(companyHolidays.holidayDate, input.holidayDate),
              ne(companyHolidays.id, holidayId),
            ),
          )
          .limit(1);
        if (dup) {
          throw new AppError(
            'HOLIDAY_DATE_EXISTS',
            `A holiday already exists on ${input.holidayDate}.`,
            409,
          );
        }
      }

      const now = new Date();
      const [updated] = await tx
        .update(companyHolidays)
        .set({
          holidayDate: input.holidayDate ?? current.holidayDate,
          name: input.name ?? current.name,
          holidayType: input.holidayType ?? current.holidayType,
          notes: input.notes !== undefined ? input.notes : current.notes,
          isActive: input.isActive ?? current.isActive,
          rowVersion: sql`${companyHolidays.rowVersion} + 1`,
          updatedByUserId: principal.userId,
          updatedAt: now,
        })
        .where(
          and(
            eq(companyHolidays.companyId, principal.companyId),
            eq(companyHolidays.id, holidayId),
            eq(companyHolidays.rowVersion, input.expectedVersion),
          ),
        )
        .returning();

      if (!updated) {
        throw new ConflictError('Holiday was modified by another request. Refresh and retry.');
      }

      const isStatusToggleOnly =
        input.isActive !== undefined &&
        input.isActive !== current.isActive &&
        input.holidayDate === undefined &&
        input.name === undefined &&
        input.holidayType === undefined &&
        input.notes === undefined;

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: isStatusToggleOnly ? 'admin.holiday.toggled' : 'admin.holiday.updated',
        targetType: 'company_holiday',
        targetId: holidayId,
        requestId,
        metadata: {
          holidayDate: updated.holidayDate,
          name: updated.name,
          holidayType: updated.holidayType,
          isActive: updated.isActive,
        },
      });

      return updated;
    });
  }

  async seedDefaultHolidays(
    principal: AuthenticatedPrincipal,
    year: 2026 | 2027,
    requestId: string,
  ) {
    return db.transaction(async (tx) => {
      const result = await seedDefaultCompanyHolidaysInTx(tx, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        year,
      });

      await createAuthRepository(tx).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'admin.holiday.defaults_seeded',
        targetType: 'company_holiday',
        targetId: principal.companyId,
        requestId,
        metadata: {
          year,
          insertedCount: result.insertedCount,
          skippedCount: result.skippedCount,
        },
      });

      return result;
    });
  }
}

export const adminOpsService = new AdminOpsService();
