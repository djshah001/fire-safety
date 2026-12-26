import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { isAdministrator } from '../../core/security/administrator.js';
import { AppError, ConflictError, ForbiddenError, NotFoundError } from '../../core/errors/appError.js';
import { hashPassword } from '../../core/security/password.js';
import { systemAdminPermissionCodes, type PermissionCode } from '../../core/security/permissions.js';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  amcContracts,
  amcServiceTickets,
  amcVisits,
  hrEmployees,
  users,
} from '../../infrastructure/database/schema/index.js';
import { createAuthRepository } from '../auth/auth.repository.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import { getIstCalendarParts } from '../hr/attendance.calculator.js';
import { findEffectiveLeaveUserIdSetByIdsOnDate } from '../hr/effectiveLeave.js';
import { createNotificationRepository } from '../notifications/notification.repository.js';
import { assertAdminDualApprovalInTx } from '../platform/dualApproval.service.js';
import { createAdminRepository } from './admin.repository.js';
import { adminOpsService } from './adminOps.service.js';

export class AdminService {
  constructor(private readonly database: Database = db) {}

  async listUsers(principal: AuthenticatedPrincipal, input: {
    status?: 'active' | 'disabled'; search?: string; page: number; pageSize: number;
    sort: 'name' | 'email' | 'status' | 'lastLoginAt'; direction: 'asc' | 'desc';
  }) {
    const result = await createAdminRepository(this.database).listUsers({
      companyId: principal.companyId,
      status: input.status,
      search: input.search,
      sort: input.sort,
      direction: input.direction,
      limit: input.pageSize,
      offset: (input.page - 1) * input.pageSize,
    });
    const assignments = await createAdminRepository(this.database)
      .listUserRoles(principal.companyId, result.items.map((user) => user.id));
    return {
      ...result,
      items: result.items.map((user) => ({
        ...user,
        roles: assignments.filter((assignment) => assignment.userId === user.id).map((assignment) => ({
          id: assignment.roleId,
          code: assignment.code,
          name: assignment.name,
        })),
      })),
      page: input.page,
      pageSize: input.pageSize,
    };
  }

  async listRoles(principal: AuthenticatedPrincipal, includeInactive = false) {
    const repository = createAdminRepository(this.database);
    const [roleRows, mappings] = await Promise.all([
      repository.listRoles(principal.companyId, includeInactive),
      repository.listRolePermissions(principal.companyId),
    ]);
    return roleRows.map((role) => ({
      ...role,
      permissionCodes: mappings.filter((mapping) => mapping.roleId === role.id)
        .map((mapping) => mapping.permissionCode),
    }));
  }

  listPermissions() {
    return createAdminRepository(this.database).listPermissions();
  }

  private async assertPermissions(repository: ReturnType<typeof createAdminRepository>, permissionCodes: string[]) {
    const uniqueCodes = [...new Set(permissionCodes)];
    const matching = await repository.findPermissions(uniqueCodes);
    if (matching.length !== uniqueCodes.length) {
      throw new ConflictError('One or more permissions are unknown or unavailable.');
    }
    return uniqueCodes as PermissionCode[];
  }

  async createRole(principal: AuthenticatedPrincipal, input: {
    code: string; name: string; description?: string; permissionCodes: string[];
  }, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createAdminRepository(transaction);
      const permissionCodes = await this.assertPermissions(repository, input.permissionCodes);
      const role = await repository.createRole({
        companyId: principal.companyId,
        code: input.code,
        name: input.name,
        description: input.description,
        isSystem: false,
      });
      await repository.replaceRolePermissions(role!.id, permissionCodes);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.role_created',
        targetType: 'role',
        targetId: role!.id,
        requestId,
        metadata: { code: input.code, permissionCodes },
      });
      return { ...role!, permissionCodes };
    });
  }

  async updateRole(principal: AuthenticatedPrincipal, roleId: string, input: {
    expectedVersion: number; name: string; description?: string; permissionCodes: string[]; reason: string;
  }, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createAdminRepository(transaction);
      const current = await repository.findRole(principal.companyId, roleId);
      if (!current || !current.isActive) throw new ConflictError('The role is unavailable or inactive.');
      if (current.isSystem) throw new ForbiddenError('System role names cannot be changed. Edit only their permissions.');
      const permissionCodes = await this.assertPermissions(repository, input.permissionCodes);
      const now = new Date();
      const role = await repository.updateCustomRole({
        companyId: principal.companyId,
        roleId,
        expectedVersion: input.expectedVersion,
        name: input.name,
        description: input.description,
        now,
      });
      if (!role) throw new ConflictError('The role changed before this update. Refresh and try again.');
      await repository.replaceRolePermissions(roleId, permissionCodes);
      const affected = await repository.listCurrentRoleUserIds(principal.companyId, roleId, now);
      const affectedUserIds = [...new Set(affected.map((assignment) => assignment.userId))];
      await repository.invalidateUsers(principal.companyId, affectedUserIds, now);
      const authRepository = createAuthRepository(transaction);
      await Promise.all(affectedUserIds.map((userId) => authRepository.revokeUserSessions(
        userId, now, 'role_changed',
      )));
      await authRepository.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.role_updated',
        targetType: 'role',
        targetId: roleId,
        requestId,
        metadata: { permissionCodes, reason: input.reason, affectedUserCount: affectedUserIds.length },
      });
      return { ...role, permissionCodes };
    });
  }

  async updateRolePermissions(principal: AuthenticatedPrincipal, roleId: string, input: {
    expectedVersion: number; permissionCodes: string[]; reason: string;
  }, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createAdminRepository(transaction);
      const current = await repository.findRole(principal.companyId, roleId);
      if (!current || !current.isActive) throw new ConflictError('The role is unavailable or inactive.');
      const permissionCodes = await this.assertPermissions(repository, input.permissionCodes);
      if (current.code === 'system_admin') {
        const missing = systemAdminPermissionCodes.filter((code) => !permissionCodes.includes(code));
        if (missing.length > 0) {
          throw new ConflictError('The system administrator role must retain its core administration permissions.');
        }
      }
      const now = new Date();
      const role = await repository.updateRolePermissionVersion(
        principal.companyId, roleId, input.expectedVersion, now,
      );
      if (!role) throw new ConflictError('The role changed before this update. Refresh and try again.');
      await repository.replaceRolePermissions(roleId, permissionCodes);
      const affected = await repository.listCurrentRoleUserIds(principal.companyId, roleId, now);
      const affectedUserIds = [...new Set(affected.map((assignment) => assignment.userId))];
      await repository.invalidateUsers(principal.companyId, affectedUserIds, now);
      const authRepository = createAuthRepository(transaction);
      await Promise.all(affectedUserIds.map((userId) => authRepository.revokeUserSessions(
        userId, now, 'role_permissions_changed',
      )));
      await authRepository.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.role_permissions_updated',
        targetType: 'role',
        targetId: roleId,
        requestId,
        metadata: { permissionCodes, reason: input.reason, affectedUserCount: affectedUserIds.length },
      });
      return { ...role, permissionCodes };
    });
  }

  async deactivateRole(
    principal: AuthenticatedPrincipal, roleId: string, expectedVersion: number, reason: string, requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const repository = createAdminRepository(transaction);
      const current = await repository.findRole(principal.companyId, roleId);
      if (!current || !current.isActive) throw new ConflictError('The role is unavailable or already inactive.');
      if (current.isSystem) throw new ForbiddenError('System roles cannot be deactivated.');
      if (await repository.countCurrentRoleAssignments(principal.companyId, roleId, new Date()) > 0) {
        throw new ConflictError('Reassign employees before deactivating this role.');
      }
      const role = await repository.deactivateCustomRole(
        principal.companyId, roleId, expectedVersion, new Date(),
      );
      if (!role) throw new ConflictError('The role changed before this update. Refresh and try again.');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.role_deactivated',
        targetType: 'role',
        targetId: roleId,
        requestId,
        metadata: { reason },
      });
      return role;
    });
  }

  async updateAdminEmployeeDetails(
    principal: AuthenticatedPrincipal,
    userId: string,
    input: {
      expectedUserVersion: number;
      expectedProfileVersion?: number;
      name?: string;
      employeeCode?: string;
      email?: string;
      status?: 'active' | 'disabled';
      disabledReason?: string;
      roleIds?: string[];
      newPassword?: string;
      mustChangePassword?: boolean;
      [key: string]: unknown;
    },
    requestId: string,
  ) {
    if (!isAdministrator(principal)) {
      throw new ForbiddenError('Only system administrators can update all employee details.');
    }

    return this.database.transaction(async (transaction) => {
      const repository = createAdminRepository(transaction);
      const [existingUser] = await transaction
        .select()
        .from(users)
        .where(and(eq(users.companyId, principal.companyId), eq(users.id, userId)))
        .limit(1);
      if (!existingUser) throw new NotFoundError('Employee account not found.');
      if (existingUser.rowVersion !== input.expectedUserVersion) {
        throw new ConflictError('The employee changed before this update. Refresh and try again.');
      }

      const [existingProfile] = await transaction
        .select()
        .from(hrEmployees)
        .where(and(eq(hrEmployees.companyId, principal.companyId), eq(hrEmployees.userId, userId)))
        .limit(1);
      if (existingProfile && input.expectedProfileVersion !== undefined &&
          existingProfile.rowVersion !== input.expectedProfileVersion) {
        throw new ConflictError('The employee HR profile changed before this update. Refresh and try again.');
      }
      if (existingProfile && input.reportingManagerEmployeeId !== undefined) {
        if (input.reportingManagerEmployeeId === existingProfile.id) {
          throw new AppError('INVALID_REPORTING_MANAGER', 'An employee cannot report to themselves.', 422);
        }
        if (input.reportingManagerEmployeeId) {
          let currentId: string | null =
            typeof input.reportingManagerEmployeeId === 'string'
              ? input.reportingManagerEmployeeId
              : null;
          const visited = new Set<string>();
          for (let depth = 0; depth < 100 && currentId; depth += 1) {
            if (visited.has(currentId)) {
              throw new AppError('INVALID_REPORTING_MANAGER', 'Circular reporting manager chain detected.', 422);
            }
            visited.add(currentId);
            if (currentId === existingProfile.id) {
              throw new AppError('INVALID_REPORTING_MANAGER', 'Circular reporting manager chain detected.', 422);
            }
            const [manager] = await transaction
              .select({ reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId })
              .from(hrEmployees)
              .where(and(
                eq(hrEmployees.companyId, principal.companyId),
                eq(hrEmployees.id, currentId),
              ))
              .limit(1);
            currentId = manager?.reportingManagerEmployeeId ?? null;
          }
        }
      }

      const nextEmail = input.email ? input.email.trim().toLowerCase() : existingUser.emailNormalized;
      const nextEmployeeCode = input.employeeCode
        ? input.employeeCode.trim().toUpperCase()
        : existingUser.employeeCode;
      if (nextEmail !== existingUser.emailNormalized) {
        const [emailHolder] = await transaction
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.companyId, principal.companyId), eq(users.emailNormalized, nextEmail)))
          .limit(1);
        if (emailHolder && emailHolder.id !== userId) {
          throw new ConflictError('EMAIL_ALREADY_IN_USE');
        }
      }
      if (nextEmployeeCode && nextEmployeeCode !== existingUser.employeeCode) {
        const [codeHolder] = await transaction
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.companyId, principal.companyId), eq(users.employeeCode, nextEmployeeCode)))
          .limit(1);
        if (codeHolder && codeHolder.id !== userId) {
          throw new ConflictError('EMPLOYEE_CODE_EXISTS');
        }
        if (existingProfile) {
          const [hrCodeHolder] = await transaction
            .select({ id: hrEmployees.id })
            .from(hrEmployees)
            .where(and(
              eq(hrEmployees.companyId, principal.companyId),
              eq(hrEmployees.employeeCode, nextEmployeeCode),
            ))
            .limit(1);
          if (hrCodeHolder && hrCodeHolder.id !== existingProfile.id) {
            throw new ConflictError('EMPLOYEE_CODE_EXISTS');
          }
        }
      }

      const now = new Date();
      if (input.status === 'disabled' && principal.userId === userId) {
        throw new ConflictError('LAST_ADMIN_PROTECTED');
      }
      if (input.status === 'disabled' && existingUser.status === 'active') {
        const hadAdminPermission = await repository.userHasPermission(
          principal.companyId,
          userId,
          'system.access.all',
          now,
        );
        if (hadAdminPermission) {
          const activeAdminCount = await repository.countActiveUsersWithPermission(
            principal.companyId,
            'system.access.all',
            new Date(),
          );
          if (activeAdminCount <= 1) throw new ConflictError('LAST_ADMIN_PROTECTED');
        }
      }

      if (input.roleIds) {
        const matchingRoles = await repository.findRoles(principal.companyId, input.roleIds);
        if (matchingRoles.length !== input.roleIds.length) {
          throw new ConflictError('One or more roles are inactive or do not belong to this company.');
        }
        const keepsSystemAdmin = await repository.rolesHavePermission(
          principal.companyId,
          input.roleIds,
          'system.access.all',
        );
        if (!keepsSystemAdmin && principal.userId === userId) {
          throw new ConflictError('LAST_ADMIN_PROTECTED');
        }
        if (!keepsSystemAdmin) {
          const hadSystemAdmin = await repository.userHasPermission(
            principal.companyId,
            userId,
            'system.access.all',
            now,
          );
          if (hadSystemAdmin) {
            const activeAdminCount = await repository.countActiveUsersWithPermission(
              principal.companyId,
              'system.access.all',
              now,
            );
            if (activeAdminCount <= 1) {
              throw new ConflictError('LAST_ADMIN_PROTECTED');
            }
          }
        }
      }

      const accountSensitiveChanged =
        input.email !== undefined ||
        input.status === 'disabled' ||
        input.newPassword !== undefined ||
        input.roleIds !== undefined;
      const nextPasswordHash = input.newPassword ? await hashPassword(input.newPassword) : existingUser.passwordHash;
      const nextStatus = input.status ?? existingUser.status;
      const nextDisabledAt = nextStatus === 'disabled'
        ? (existingUser.disabledAt ?? now)
        : null;
      const nextDisabledReason = nextStatus === 'disabled'
        ? (input.disabledReason?.trim() || existingUser.disabledReason || 'Disabled by administrator.')
        : null;

      const [updatedUser] = await transaction
        .update(users)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(nextEmployeeCode !== undefined ? { employeeCode: nextEmployeeCode } : {}),
          ...(input.email !== undefined ? { email: input.email.trim(), emailNormalized: nextEmail } : {}),
          status: nextStatus,
          disabledAt: nextDisabledAt,
          disabledReason: nextDisabledReason,
          ...(input.newPassword !== undefined ? {
            passwordHash: nextPasswordHash,
            mustChangePassword: input.mustChangePassword ?? true,
            passwordChangedAt: now,
          } : {}),
          ...(input.mustChangePassword !== undefined && input.newPassword === undefined
            ? { mustChangePassword: input.mustChangePassword }
            : {}),
          accessVersion: accountSensitiveChanged
            ? existingUser.accessVersion + 1
            : existingUser.accessVersion,
          rowVersion: existingUser.rowVersion + 1,
          updatedAt: now,
        })
        .where(and(
          eq(users.companyId, principal.companyId),
          eq(users.id, userId),
          eq(users.rowVersion, input.expectedUserVersion),
        ))
        .returning();
      if (!updatedUser) {
        throw new ConflictError('The employee changed before this update. Refresh and try again.');
      }

      if (input.roleIds) {
        await repository.replaceCompanyRoles(principal.companyId, userId, [...new Set(input.roleIds)], now);
      }

      let updatedProfile = existingProfile;
      if (existingProfile) {
        const profilePatch: Record<string, unknown> = {};
        const profileFields = [
          'employeeCode','fullName','workEmail','personalEmail','phone','alternatePhone','dateOfBirth','gender',
          'currentAddress','permanentAddress','emergencyContactName','emergencyContactPhone',
          'emergencyContactRelation','departmentId','designationId','reportingManagerEmployeeId',
          'branchId','defaultShiftId','employmentType','employmentStatus','joiningDate',
          'probationEndDate','confirmationDate','resignationDate','exitDate','pan','aadhaarLast4',
          'pfUan','esicNumber','bankName','bankAccountHolderName','bankAccountNumber','bankIfscCode',
          'bankBranch','upiId',
        ] as const;
        for (const field of profileFields) {
          if (input[field] !== undefined) profilePatch[field] = input[field];
        }
        if (input.fullName !== undefined) profilePatch.fullName = input.fullName;
        if (input.name !== undefined && input.fullName === undefined) profilePatch.fullName = input.name;
        if (input.email !== undefined && input.workEmail === undefined) profilePatch.workEmail = input.email.trim();
        if (Object.keys(profilePatch).length > 0) {
          const [profile] = await transaction
            .update(hrEmployees)
            .set({
              ...profilePatch,
              updatedByUserId: principal.userId,
              rowVersion: existingProfile.rowVersion + 1,
              updatedAt: now,
            } as typeof hrEmployees.$inferInsert)
            .where(and(
              eq(hrEmployees.companyId, principal.companyId),
              eq(hrEmployees.id, existingProfile.id),
              eq(hrEmployees.rowVersion, existingProfile.rowVersion),
            ))
            .returning();
          if (!profile) throw new ConflictError('The employee HR profile changed before this update.');
          updatedProfile = profile;
        }
      }

      if (accountSensitiveChanged) {
        const authRepository = createAuthRepository(transaction);
        await authRepository.revokeUserSessions(
          userId,
          now,
          input.newPassword ? 'password_reset' : input.status === 'disabled' ? 'account_disabled' : 'identity_details_changed',
        );
      }

      const changedFields = Object.keys(input).filter((key) =>
        key !== 'expectedUserVersion' &&
        key !== 'expectedProfileVersion' &&
        key !== 'newPassword' &&
        input[key] !== undefined,
      );
      const safeDiff: Record<string, unknown> = {};
      for (const field of changedFields) {
        if (['pan', 'aadhaarLast4', 'bankAccountNumber'].includes(field)) {
          const value = String(input[field] ?? '');
          safeDiff[field] = value ? `****${value.slice(-4)}` : null;
        } else if (field !== 'newPassword') {
          safeDiff[field] = input[field];
        }
      }
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'hr.employee.admin_updated',
        targetType: 'user',
        targetId: userId,
        requestId,
        metadata: { changedFields, safeDiff },
      });

      return { user: updatedUser, employee: updatedProfile ?? null };
    });
  }

  async replaceUserRoles(principal: AuthenticatedPrincipal, userId: string, input: {
    rowVersion: number; roleIds: string[]; reason: string;
  }, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const repository = createAdminRepository(transaction);
      const uniqueRoleIds = [...new Set(input.roleIds)];
      const matchingRoles = await repository.findRoles(principal.companyId, uniqueRoleIds);
      if (matchingRoles.length !== uniqueRoleIds.length) {
        throw new ConflictError('One or more roles are inactive or do not belong to this company.');
      }
      const currentAssignments = await repository.listUserRoles(principal.companyId, [userId]);
      if (!isAdministrator(principal) && principal.userId === userId) {
        const removedOwnRole = currentAssignments.some((assignment) => !uniqueRoleIds.includes(assignment.roleId));
        if (removedOwnRole) {
          throw new ForbiddenError('You may add a role to your own account, but another administrator must remove one.');
        }
      }
      const isSelfAdminRoleMutation = isAdministrator(principal) && principal.userId === userId;
      let countersignId: string | null = null;
      if (isSelfAdminRoleMutation) {
        const dualApproval = await assertAdminDualApprovalInTx(transaction, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'user',
          entityId: userId,
          action: 'identity.user_roles_self_updated',
          requireUnconditional: true,
          payload: {
            userId,
            rowVersion: input.rowVersion,
            roleIds: [...uniqueRoleIds].sort(),
          },
          reason: input.reason,
          requestId,
        });
        countersignId = dualApproval.countersignId;
      }
      const now = new Date();
      const user = await repository.bumpUserAccessVersion(
        principal.companyId, userId, input.rowVersion, now,
      );
      if (!user) throw new ConflictError('The employee changed before this update. Refresh and try again.');
      await repository.replaceCompanyRoles(principal.companyId, userId, uniqueRoleIds, now);
      const authRepository = createAuthRepository(transaction);
      await authRepository.revokeUserSessions(userId, now, 'role_assignments_changed');
      await authRepository.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.user_roles_updated',
        targetType: 'user',
        targetId: userId,
        requestId,
        metadata: {
          roleIds: uniqueRoleIds,
          reason: input.reason,
          ...(isSelfAdminRoleMutation ? { administratorOverride: true, countersignId } : {}),
        },
      });
      return user;
    });
  }

  async createUser(principal: AuthenticatedPrincipal, input: {
    employeeCode?: string; name: string; email: string; temporaryPassword: string; roleIds: string[];
  }, requestId: string) {
    const passwordHash = await hashPassword(input.temporaryPassword);
    return this.database.transaction(async (transaction) => {
      const repository = createAdminRepository(transaction);
      const matchingRoles = await repository.findRoles(principal.companyId, input.roleIds);
      if (matchingRoles.length !== new Set(input.roleIds).size) {
        throw new ConflictError('One or more roles are inactive or do not belong to this company.');
      }
      const user = await repository.createUser({
        companyId: principal.companyId,
        employeeCode: input.employeeCode,
        name: input.name,
        email: input.email,
        emailNormalized: input.email,
        passwordHash,
        mustChangePassword: true,
      });
      await repository.assignCompanyRoles(principal.companyId, user!.id, input.roleIds);
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.user_created',
        targetType: 'user',
        targetId: user!.id,
        requestId,
        metadata: { roleIds: input.roleIds },
      });
      return user!;
    });
  }

  async disableUser(principal: AuthenticatedPrincipal, userId: string, rowVersion: number, reason: string, requestId: string) {
    if (!isAdministrator(principal) && principal.userId === userId) throw new ForbiddenError('You cannot disable your own account.');
    return this.database.transaction(async (transaction) => {
      const now = new Date();
      const adminRepo = createAdminRepository(transaction);
      const existing = await adminRepo.findUser(principal.companyId, userId);
      let countersignId: string | null = null;
      if (
        existing &&
        existing.status === 'active' &&
        userId !== principal.userId &&
        (await adminRepo.userHasPermission(principal.companyId, userId, 'system.access.all', now))
      ) {
        const dualApproval = await assertAdminDualApprovalInTx(transaction, {
          companyId: principal.companyId,
          initiatorUserId: principal.userId,
          entityType: 'user',
          entityId: userId,
          action: 'identity.admin_user_disabled',
          requireUnconditional: true,
          payload: { userId, rowVersion },
          reason,
          requestId,
          now,
        });
        countersignId = dualApproval.countersignId;
      }
      const user = await adminRepo
        .disableUser(principal.companyId, userId, rowVersion, reason, now);
      if (!user) throw new ConflictError('The employee was changed by another request. Refresh and try again.');
      const authRepository = createAuthRepository(transaction);
      await authRepository.revokeUserSessions(userId, now, 'account_disabled');
      await authRepository.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.user_disabled',
        targetType: 'user',
        targetId: userId,
        requestId,
        metadata: { reason, ...(countersignId ? { countersignId } : {}) },
      });
      return user;
    });
  }

  async enableUser(principal: AuthenticatedPrincipal, userId: string, rowVersion: number, reason: string, requestId: string) {
    return this.database.transaction(async (transaction) => {
      const now = new Date();
      const user = await createAdminRepository(transaction)
        .enableUser(principal.companyId, userId, rowVersion, now);
      if (!user) throw new ConflictError('The employee was changed by another request. Refresh and try again.');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.user_enabled',
        targetType: 'user',
        targetId: userId,
        requestId,
        metadata: { reason },
      });
      return user;
    });
  }

  async resetUserPassword(principal: AuthenticatedPrincipal, userId: string, input: {
    rowVersion: number; temporaryPassword: string; reason: string;
  }, requestId: string) {
    const passwordHash = await hashPassword(input.temporaryPassword);
    return this.database.transaction(async (transaction) => {
      const now = new Date();
      const user = await createAdminRepository(transaction).setTemporaryPassword(
        principal.companyId, userId, input.rowVersion, passwordHash, now,
      );
      if (!user) throw new ConflictError('The employee was changed by another request. Refresh and try again.');
      const authRepository = createAuthRepository(transaction);
      await authRepository.revokeUserSessions(userId, now, 'admin_password_reset');
      await authRepository.appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.password_reset_by_admin',
        targetType: 'user',
        targetId: userId,
        requestId,
        metadata: { reason: input.reason },
      });
      return user;
    });
  }

  async getEmployeeWorkload(principal: AuthenticatedPrincipal, employeeId: string) {
    const repository = createAdminRepository(this.database);
    const employee = await repository.findUser(principal.companyId, employeeId);
    if (!employee) throw new NotFoundError('Employee not found.');
    const workload = await repository.getEmployeeWorkload(principal.companyId, employeeId);
    return {
      employee: {
        id: employee.id,
        name: employee.name,
        email: employee.email,
        status: employee.status,
        rowVersion: employee.rowVersion,
        isOnLeave: employee.isOnLeave,
        leaveStartDate: employee.leaveStartDate,
        leaveEndDate: employee.leaveEndDate,
        coveringEmployeeId: employee.coveringEmployeeId,
        leaveReason: employee.leaveReason,
      },
      workload,
    };
  }

  async leaveHandover(
    principal: AuthenticatedPrincipal,
    employeeId: string,
    input: LeaveHandoverTxInput & { rowVersion: number },
    requestId: string,
  ) {
    if (input.coveringEmployeeId === employeeId) {
      throw new AppError('VALIDATION_ERROR', 'Choose a different employee to cover this handover.', 422);
    }

    return this.database.transaction((transaction) =>
      executeLeaveHandoverInTx(transaction, principal, employeeId, input, requestId, {
        markUserOnLeaveRow: true,
        rowVersion: input.rowVersion,
      }),
    );
  }

  async returnFromLeave(
    principal: AuthenticatedPrincipal,
    employeeId: string,
    input: { rowVersion: number; notes?: string },
    requestId: string,
  ) {
    return this.database.transaction(async (transaction) => {
      const now = new Date();
      const user = await createAdminRepository(transaction).returnUserFromLeave(
        principal.companyId,
        employeeId,
        input.rowVersion,
        now,
      );
      if (!user) throw new ConflictError('The employee changed before returning from leave. Refresh and try again.');
      await createAuthRepository(transaction).appendAuditEvent({
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'identity.employee_returned_from_leave',
        targetType: 'user',
        targetId: employeeId,
        requestId,
        metadata: { notes: input.notes ?? null },
      });
      return user;
    });
  }

  async createUserFromImportInTx(
    transaction: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    input: {
      employeeCode: string;
      name: string;
      email: string;
      status: 'active' | 'disabled';
      roleIds: string[];
    },
    requestId: string,
    auditAction = 'data_exchange.employee_created',
  ) {
    if (!isAdministrator(principal)) {
      throw new ForbiddenError('System administrator access is required to import employees.');
    }

    const repository = createAdminRepository(transaction);
    const uniqueRoleIds = [...new Set(input.roleIds)];
    const matchingRoles = await repository.findRoles(principal.companyId, uniqueRoleIds);
    if (matchingRoles.length !== uniqueRoleIds.length) {
      throw new ConflictError('One or more roles are inactive or do not belong to this company.');
    }

    const placeholderSecret = `${randomBytes(24).toString('base64url')}Aa1!`;
    const passwordHash = await hashPassword(placeholderSecret);
    const now = new Date();
    const emailNormalized = input.email.trim().toLowerCase();

    const user = await repository.createUser({
      companyId: principal.companyId,
      employeeCode: input.employeeCode,
      name: input.name,
      email: emailNormalized,
      emailNormalized,
      passwordHash,
      status: input.status,
      mustChangePassword: true,
      disabledAt: input.status === 'disabled' ? now : null,
      disabledReason:
        input.status === 'disabled' ? 'Created disabled via employee data exchange import.' : null,
    });

    await repository.assignCompanyRoles(principal.companyId, user!.id, uniqueRoleIds);
    await createAuthRepository(transaction).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: auditAction,
      targetType: 'user',
      targetId: user!.id,
      requestId,
      metadata: {
        employeeCode: input.employeeCode,
        status: input.status,
        roleIds: uniqueRoleIds,
      },
    });

    return user!;
  }

  async updateUserFromImportInTx(
    transaction: DatabaseExecutor,
    principal: AuthenticatedPrincipal,
    userId: string,
    expectedVersion: number,
    input: {
      employeeCode: string;
      name: string;
      email: string;
      status: 'active' | 'disabled';
      roleIds: string[];
    },
    requestId: string,
    auditAction = 'data_exchange.employee_updated',
  ) {
    if (!isAdministrator(principal)) {
      throw new ForbiddenError('System administrator access is required to import employees.');
    }

    const repository = createAdminRepository(transaction);
    const existing = await repository.findUser(principal.companyId, userId);
    if (!existing) {
      throw new NotFoundError('Employee account was not found.');
    }
    if (existing.rowVersion !== expectedVersion) {
      throw new ConflictError('The employee changed before this update. Refresh and try again.');
    }

    const now = new Date();
    const uniqueRoleIds = [...new Set(input.roleIds)];
    const matchingRoles = await repository.findRoles(principal.companyId, uniqueRoleIds);
    if (matchingRoles.length !== uniqueRoleIds.length) {
      throw new ConflictError('One or more roles are inactive or do not belong to this company.');
    }

    const currentAssignments = await repository.listUserRoles(principal.companyId, [userId], now);
    const currentRoleIds = currentAssignments.map((a) => a.roleId).sort();
    const nextRoleIds = [...uniqueRoleIds].sort();
    const rolesChanged =
      currentRoleIds.length !== nextRoleIds.length ||
      currentRoleIds.some((id, idx) => id !== nextRoleIds[idx]);

    if (existing.status === 'active' && input.status === 'disabled') {
      if (userId === principal.userId) {
        throw new ConflictError('You cannot disable your own signed-in administrator account.');
      }

      const workload = await adminOpsService.inspectExtendedWorkload(
        principal.companyId,
        userId,
        transaction,
      );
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
      if (totalActiveItems > 0) {
        throw new ConflictError(
          `Employee '${existing.name}' has ${totalActiveItems} active workload item(s) across CRM, Engineering, or AMC and must be handed over before disabling.`,
        );
      }
    }

    const hadAdminPermission =
      existing.status === 'active' &&
      (await repository.userHasPermission(principal.companyId, userId, 'system.access.all', now));
    if (hadAdminPermission) {
      const keepsAdminPermission =
        input.status === 'active' &&
        (await repository.rolesHavePermission(
          principal.companyId,
          uniqueRoleIds,
          'system.access.all',
        ));
      if (!keepsAdminPermission) {
        const activeAdmins = await repository.countActiveUsersWithPermission(
          principal.companyId,
          'system.access.all',
          now,
        );
        if (activeAdmins <= 1) {
          throw new ConflictError('At least one active company administrator must remain.');
        }
      }
    }

    const emailNormalized = input.email.trim().toLowerCase();
    const nextDisabledAt =
      input.status === 'disabled' ? (existing.disabledAt ?? now) : null;
    const nextDisabledReason =
      input.status === 'disabled'
        ? (existing.disabledReason ?? 'Disabled via employee data exchange import.')
        : null;

    const updated = await repository.updateUserFromImport({
      companyId: principal.companyId,
      userId,
      expectedVersion,
      employeeCode: input.employeeCode,
      name: input.name,
      email: emailNormalized,
      emailNormalized,
      status: input.status,
      disabledAt: nextDisabledAt,
      disabledReason: nextDisabledReason,
      now,
    });
    if (!updated) {
      throw new ConflictError('The employee changed before this update. Refresh and try again.');
    }

    if (rolesChanged) {
      await repository.replaceCompanyRoles(principal.companyId, userId, uniqueRoleIds, now);
    }

    const authRepository = createAuthRepository(transaction);
    const shouldRevokeSessions =
      input.status === 'disabled' ||
      rolesChanged ||
      existing.emailNormalized !== emailNormalized;
    if (shouldRevokeSessions) {
      const revokeReason =
        input.status === 'disabled'
          ? 'account_disabled'
          : rolesChanged
            ? 'role_assignments_changed'
            : 'employee_updated';
      await authRepository.revokeUserSessions(userId, now, revokeReason);
    }

    await authRepository.appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: auditAction,
      targetType: 'user',
      targetId: userId,
      requestId,
      metadata: {
        employeeCode: input.employeeCode,
        status: input.status,
        rolesChanged,
        roleIds: uniqueRoleIds,
      },
    });

    return updated;
  }
}

export const adminService = new AdminService();

export type LeaveHandoverTxInput = {
  leaveStartDate: string;
  leaveEndDate?: string;
  coveringEmployeeId: string;
  leaveReason: string;
  reassignLeads: boolean;
  reassignReminders: boolean;
  reassignDesignHeadJobs: boolean;
  reassignDesignEngineerJobs: boolean;
  reassignBoqReviews: boolean;
  reassignAmc?: boolean;
  leadIds?: string[];
  reminderIds?: string[];
  designHeadJobIds?: string[];
  designEngineerJobIds?: string[];
  boqReviewIds?: string[];
};

export async function executeLeaveHandoverInTx(
  transaction: DatabaseExecutor,
  principal: AuthenticatedPrincipal,
  employeeId: string,
  input: LeaveHandoverTxInput,
  requestId: string,
  options: {
    markUserOnLeaveRow: boolean;
    rowVersion?: number;
    leaveRequestId?: string;
  },
) {
  if (input.coveringEmployeeId === employeeId) {
    throw new AppError('VALIDATION_ERROR', 'Choose a different employee to cover this handover.', 422);
  }

  const repository = createAdminRepository(transaction);
  const [employee, covering] = await Promise.all([
    repository.findUser(principal.companyId, employeeId),
    repository.findUser(principal.companyId, input.coveringEmployeeId),
  ]);
  if (!employee || employee.status !== 'active') {
    throw new NotFoundError('Active employee not found.');
  }
  if (!covering || covering.status !== 'active') {
    throw new AppError('VALIDATION_ERROR', 'Covering employee must be an active user.', 422);
  }

  const now = new Date();
  const todayIst = getIstCalendarParts(now).dateString;
  const hasRealExecutor = typeof (transaction as { select?: unknown }).select === 'function';
  let coveringOnLeave = Boolean(covering.isOnLeave);
  if (hasRealExecutor) {
    const leaveSet = await findEffectiveLeaveUserIdSetByIdsOnDate(
      transaction,
      principal.companyId,
      [covering.id],
      todayIst,
    );
    coveringOnLeave = leaveSet.has(covering.id);
  }
  if (coveringOnLeave) {
    throw new ConflictError(
      `${covering.name} is currently marked On Leave. Choose an available covering employee.`,
    );
  }

  const [coveringIsAdmin, canDesignHead, canDesignEngineer] = await Promise.all([
    repository.userHasPermission(principal.companyId, covering.id, 'system.access.all', now),
    repository.userHasPermission(principal.companyId, covering.id, 'engineering.design.review', now),
    repository.userHasPermission(principal.companyId, covering.id, 'engineering.design.write', now),
  ]);

  let updatedEmployee: Awaited<ReturnType<typeof repository.markUserOnLeave>> | typeof employee =
    employee;
  if (options.markUserOnLeaveRow) {
    updatedEmployee = await repository.markUserOnLeave({
      companyId: principal.companyId,
      userId: employeeId,
      rowVersion: options.rowVersion ?? employee.rowVersion,
      leaveStartDate: input.leaveStartDate,
      leaveEndDate: input.leaveEndDate,
      coveringEmployeeId: covering.id,
      leaveReason: input.leaveReason,
      now,
    });
    if (!updatedEmployee) {
      throw new ConflictError(
        'The employee changed before leave handover completed. Refresh and try again.',
      );
    }
  }

  const workload = await repository.getEmployeeWorkload(principal.companyId, employeeId);
  const filterByIds = <T extends { id: string }>(
    items: T[],
    enabled: boolean,
    selectedIds?: string[],
  ) => {
    if (!enabled) return [];
    if (!selectedIds) return items;
    const set = new Set(selectedIds);
    return items.filter((item) => set.has(item.id));
  };

  const selectedLeads = filterByIds(workload.leads, input.reassignLeads, input.leadIds);
  const selectedReminders = filterByIds(
    workload.reminders,
    input.reassignReminders,
    input.reminderIds,
  );
  const selectedHeadJobs = filterByIds(
    workload.designHeadJobs,
    input.reassignDesignHeadJobs,
    input.designHeadJobIds,
  );
  const selectedEngineerJobs = filterByIds(
    workload.designEngineerJobs,
    input.reassignDesignEngineerJobs,
    input.designEngineerJobIds,
  );
  const selectedBoqs = filterByIds(
    workload.boqReviews,
    input.reassignBoqReviews,
    input.boqReviewIds,
  );

  if (selectedHeadJobs.length > 0 && !canDesignHead) {
    throw new ConflictError(
      `${covering.name} lacks design review permission to take over Design Head tasks.`,
    );
  }
  if (selectedEngineerJobs.length > 0 && !canDesignEngineer) {
    throw new ConflictError(
      `${covering.name} lacks engineering design write permission to take over Design Engineer tasks.`,
    );
  }

  const logEntries: Array<{
    companyId: string;
    fromUserId: string;
    toUserId: string;
    entityType: 'lead' | 'reminder' | 'design_job_head' | 'design_job_engineer' | 'boq_review';
    entityId: string;
    reason: string;
    reassignedByUserId: string;
  }> = [];

  for (const lead of selectedLeads) {
    await repository.reassignLeadOwner(
      principal.companyId,
      lead.id,
      covering.id,
      now,
      principal.userId,
    );
    logEntries.push({
      companyId: principal.companyId,
      fromUserId: employeeId,
      toUserId: covering.id,
      entityType: 'lead',
      entityId: lead.id,
      reason: input.leaveReason,
      reassignedByUserId: principal.userId,
    });
  }

  for (const reminder of selectedReminders) {
    await repository.reassignReminder(
      principal.companyId,
      reminder.id,
      reminder.ruleId,
      reminder.leadId,
      covering.id,
      now,
    );
    logEntries.push({
      companyId: principal.companyId,
      fromUserId: employeeId,
      toUserId: covering.id,
      entityType: 'reminder',
      entityId: reminder.id,
      reason: input.leaveReason,
      reassignedByUserId: principal.userId,
    });
  }

  for (const job of selectedHeadJobs) {
    if (!coveringIsAdmin && job.designerUserId === covering.id) {
      throw new ConflictError(
        `Cannot assign ${covering.name} as Design Head on "${job.title}" because they are already its Design Engineer (self-approval is not allowed for non-administrators).`,
      );
    }
    await repository.reassignDesignHead(
      principal.companyId,
      job.id,
      covering.id,
      now,
      principal.userId,
    );
    logEntries.push({
      companyId: principal.companyId,
      fromUserId: employeeId,
      toUserId: covering.id,
      entityType: 'design_job_head',
      entityId: job.id,
      reason: input.leaveReason,
      reassignedByUserId: principal.userId,
    });
  }

  for (const job of selectedEngineerJobs) {
    if (!coveringIsAdmin && job.designHeadUserId === covering.id) {
      throw new ConflictError(
        `Cannot assign ${covering.name} as Design Engineer on "${job.title}" because they are already its Design Head (self-approval is not allowed for non-administrators).`,
      );
    }
    await repository.reassignDesignEngineer(
      principal.companyId,
      job.id,
      covering.id,
      now,
      principal.userId,
    );
    logEntries.push({
      companyId: principal.companyId,
      fromUserId: employeeId,
      toUserId: covering.id,
      entityType: 'design_job_engineer',
      entityId: job.id,
      reason: input.leaveReason,
      reassignedByUserId: principal.userId,
    });
  }

  for (const boq of selectedBoqs) {
    const transferCosting =
      boq.costingUserId === employeeId && ['submitted', 'costing'].includes(boq.status);
    const transferPurchaseHead =
      boq.purchaseHeadUserId === employeeId &&
      ['submitted', 'costing', 'purchase_review'].includes(boq.status);
    const transferAdminApprover =
      boq.adminApproverUserId === employeeId &&
      ['submitted', 'costing', 'purchase_review', 'admin_review'].includes(boq.status);
    if (!transferCosting && !transferPurchaseHead && !transferAdminApprover) continue;

    if (!coveringIsAdmin && (transferPurchaseHead || transferAdminApprover)) {
      const isContributor =
        boq.createdByUserId === covering.id ||
        boq.submittedByUserId === covering.id ||
        (await repository.hasBoqContributor(principal.companyId, boq.id, covering.id));
      if (isContributor) {
        throw new ConflictError(
          `Cannot transfer BOQ review on "${boq.jobTitle}" R${boq.revisionNumber} to ${covering.name} because they prepared or contributed to it (self-approval is not allowed for non-administrators).`,
        );
      }
    }
    await repository.reassignBoqRole(
      principal.companyId,
      boq.id,
      employeeId,
      covering.id,
      {
        costing: transferCosting,
        purchaseHead: transferPurchaseHead,
        adminApprover: transferAdminApprover,
      },
      now,
    );
    logEntries.push({
      companyId: principal.companyId,
      fromUserId: employeeId,
      toUserId: covering.id,
      entityType: 'boq_review',
      entityId: boq.id,
      reason: input.leaveReason,
      reassignedByUserId: principal.userId,
    });
  }

  await repository.insertReassignmentLogs(logEntries);

  let amcReassignedCount = 0;
  if (!options.markUserOnLeaveRow && input.reassignAmc !== false && hasRealExecutor) {
    const extended = await adminOpsService.inspectExtendedWorkload(
      principal.companyId,
      employeeId,
      transaction,
    );
    for (const amc of extended.amcContractsManaged) {
      await transaction
        .update(amcContracts)
        .set({ assignedManagerUserId: covering.id, updatedAt: now })
        .where(and(eq(amcContracts.companyId, principal.companyId), eq(amcContracts.id, amc.id)));
      amcReassignedCount += 1;
    }
    for (const amc of extended.amcContractsDefaultTech) {
      await transaction
        .update(amcContracts)
        .set({ defaultTechnicianUserId: covering.id, updatedAt: now })
        .where(and(eq(amcContracts.companyId, principal.companyId), eq(amcContracts.id, amc.id)));
      amcReassignedCount += 1;
    }
    for (const visit of extended.amcVisits) {
      await transaction
        .update(amcVisits)
        .set({ assignedTechnicianUserId: covering.id, updatedAt: now })
        .where(and(eq(amcVisits.companyId, principal.companyId), eq(amcVisits.id, visit.id)));
      amcReassignedCount += 1;
    }
    for (const ticket of extended.amcTickets) {
      await transaction
        .update(amcServiceTickets)
        .set({ assignedTechnicianUserId: covering.id, updatedAt: now })
        .where(
          and(
            eq(amcServiceTickets.companyId, principal.companyId),
            eq(amcServiceTickets.id, ticket.id),
          ),
        );
      amcReassignedCount += 1;
    }
  }

  const summary = {
    leads: selectedLeads.length,
    reminders: selectedReminders.length,
    designHeadJobs: selectedHeadJobs.length,
    designEngineerJobs: selectedEngineerJobs.length,
    boqReviews: logEntries.filter((entry) => entry.entityType === 'boq_review').length,
    ...(options.markUserOnLeaveRow ? {} : { amcItems: amcReassignedCount }),
  };

  const totalTransferred = logEntries.length + amcReassignedCount;
  if (totalTransferred > 0) {
    await createNotificationRepository(transaction).create({
      companyId: principal.companyId,
      recipientUserId: covering.id,
      type: 'identity.leave_handover_assigned',
      severity: 'info',
      title: 'Leave handover tasks assigned to you',
      message: `Covering for ${employee.name} (${input.leaveStartDate}${input.leaveEndDate ? ` to ${input.leaveEndDate}` : ''}): ${totalTransferred} item(s) reassigned.`,
      link: '/crm/leads',
      targetType: 'user',
      targetId: employeeId,
      dedupKey: options.leaveRequestId
        ? `hr-leave-handover:${options.leaveRequestId}:${covering.id}`
        : `leave-handover:${employeeId}:${updatedEmployee!.rowVersion}`,
    });
  }

  if (options.markUserOnLeaveRow) {
    await createAuthRepository(transaction).appendAuditEvent({
      companyId: principal.companyId,
      actorUserId: principal.userId,
      action: 'identity.employee_leave_handover',
      targetType: 'user',
      targetId: employeeId,
      requestId,
      metadata: {
        coveringEmployeeId: covering.id,
        leaveStartDate: input.leaveStartDate,
        leaveEndDate: input.leaveEndDate ?? null,
        leaveReason: input.leaveReason,
        reassignedCounts: summary,
      },
    });
  }

  return { user: updatedEmployee!, reassigned: summary };
}
