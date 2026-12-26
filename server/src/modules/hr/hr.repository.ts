import { and, asc, count, desc, eq, ilike, isNull, isNotNull, ne, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type Database, type DatabaseExecutor } from '../../infrastructure/database/db.js';
import { branches, users } from '../../infrastructure/database/schema/index.js';
import {
  hrDepartments,
  hrDesignations,
  hrEmployeeDocuments,
  hrEmployees,
  hrShifts,
} from '../../infrastructure/database/schema/hr.js';
import type { HrEmployeeListQuery } from './hr.schemas.js';

export function createHrRepository(executor: DatabaseExecutor = db) {
  return {
    // ---- Masters: Departments ----
    async listDepartments(
      companyId: string,
      options: { includeInactive?: boolean; search?: string } = {},
    ) {
      const conditions = [eq(hrDepartments.companyId, companyId)];
      if (!options.includeInactive) {
        conditions.push(eq(hrDepartments.isActive, true));
      }
      if (options.search) {
        conditions.push(
          or(
            ilike(hrDepartments.code, `%${options.search}%`),
            ilike(hrDepartments.name, `%${options.search}%`),
          )!,
        );
      }
      return executor
        .select()
        .from(hrDepartments)
        .where(and(...conditions))
        .orderBy(asc(hrDepartments.name), asc(hrDepartments.code));
    },

    async findDepartment(companyId: string, id: string) {
      const [row] = await executor
        .select()
        .from(hrDepartments)
        .where(and(eq(hrDepartments.companyId, companyId), eq(hrDepartments.id, id)))
        .limit(1);
      return row ?? null;
    },

    async findDepartmentByCode(companyId: string, code: string) {
      const [row] = await executor
        .select()
        .from(hrDepartments)
        .where(and(eq(hrDepartments.companyId, companyId), eq(hrDepartments.code, code)))
        .limit(1);
      return row ?? null;
    },

    async findDepartmentByNameInsensitive(companyId: string, name: string, excludeId?: string) {
      const conditions = [
        eq(hrDepartments.companyId, companyId),
        sql`lower(${hrDepartments.name}) = lower(${name})`,
      ];
      if (excludeId) {
        conditions.push(ne(hrDepartments.id, excludeId));
      }
      const [row] = await executor
        .select()
        .from(hrDepartments)
        .where(and(...conditions))
        .limit(1);
      return row ?? null;
    },

    async createDepartment(input: typeof hrDepartments.$inferInsert) {
      const [row] = await executor.insert(hrDepartments).values(input).returning();
      return row!;
    },

    async updateDepartment(
      companyId: string,
      id: string,
      expectedVersion: number,
      patch: Partial<typeof hrDepartments.$inferInsert>,
      now: Date,
    ) {
      const [row] = await executor
        .update(hrDepartments)
        .set({
          ...patch,
          rowVersion: expectedVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(hrDepartments.companyId, companyId),
            eq(hrDepartments.id, id),
            eq(hrDepartments.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async countActiveEmployeesInDepartment(companyId: string, departmentId: string): Promise<number> {
      const [row] = await executor
        .select({ total: count() })
        .from(hrEmployees)
        .where(
          and(
            eq(hrEmployees.companyId, companyId),
            eq(hrEmployees.departmentId, departmentId),
            ne(hrEmployees.employmentStatus, 'exited'),
          ),
        );
      return Number(row?.total ?? 0);
    },

    // ---- Masters: Designations ----
    async listDesignations(
      companyId: string,
      options: { includeInactive?: boolean; search?: string } = {},
    ) {
      const conditions = [eq(hrDesignations.companyId, companyId)];
      if (!options.includeInactive) {
        conditions.push(eq(hrDesignations.isActive, true));
      }
      if (options.search) {
        conditions.push(
          or(
            ilike(hrDesignations.code, `%${options.search}%`),
            ilike(hrDesignations.name, `%${options.search}%`),
          )!,
        );
      }
      return executor
        .select({
          id: hrDesignations.id,
          companyId: hrDesignations.companyId,
          code: hrDesignations.code,
          name: hrDesignations.name,
          departmentId: hrDesignations.departmentId,
          departmentCode: hrDepartments.code,
          departmentName: hrDepartments.name,
          isActive: hrDesignations.isActive,
          rowVersion: hrDesignations.rowVersion,
          createdByUserId: hrDesignations.createdByUserId,
          updatedByUserId: hrDesignations.updatedByUserId,
          createdAt: hrDesignations.createdAt,
          updatedAt: hrDesignations.updatedAt,
        })
        .from(hrDesignations)
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrDesignations.departmentId))
        .where(and(...conditions))
        .orderBy(asc(hrDesignations.name), asc(hrDesignations.code));
    },

    async findDesignation(companyId: string, id: string) {
      const [row] = await executor
        .select()
        .from(hrDesignations)
        .where(and(eq(hrDesignations.companyId, companyId), eq(hrDesignations.id, id)))
        .limit(1);
      return row ?? null;
    },

    async findDesignationByCode(companyId: string, code: string) {
      const [row] = await executor
        .select()
        .from(hrDesignations)
        .where(and(eq(hrDesignations.companyId, companyId), eq(hrDesignations.code, code)))
        .limit(1);
      return row ?? null;
    },

    async createDesignation(input: typeof hrDesignations.$inferInsert) {
      const [row] = await executor.insert(hrDesignations).values(input).returning();
      return row!;
    },

    async updateDesignation(
      companyId: string,
      id: string,
      expectedVersion: number,
      patch: Partial<typeof hrDesignations.$inferInsert>,
      now: Date,
    ) {
      const [row] = await executor
        .update(hrDesignations)
        .set({
          ...patch,
          rowVersion: expectedVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(hrDesignations.companyId, companyId),
            eq(hrDesignations.id, id),
            eq(hrDesignations.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async countActiveEmployeesInDesignation(companyId: string, designationId: string): Promise<number> {
      const [row] = await executor
        .select({ total: count() })
        .from(hrEmployees)
        .where(
          and(
            eq(hrEmployees.companyId, companyId),
            eq(hrEmployees.designationId, designationId),
            ne(hrEmployees.employmentStatus, 'exited'),
          ),
        );
      return Number(row?.total ?? 0);
    },

    // ---- Masters: Shifts ----
    async listShifts(
      companyId: string,
      options: { includeInactive?: boolean; search?: string } = {},
    ) {
      const conditions = [eq(hrShifts.companyId, companyId)];
      if (!options.includeInactive) {
        conditions.push(eq(hrShifts.isActive, true));
      }
      if (options.search) {
        conditions.push(
          or(
            ilike(hrShifts.code, `%${options.search}%`),
            ilike(hrShifts.name, `%${options.search}%`),
          )!,
        );
      }
      return executor
        .select()
        .from(hrShifts)
        .where(and(...conditions))
        .orderBy(desc(hrShifts.isDefault), asc(hrShifts.name), asc(hrShifts.code));
    },

    async findShift(companyId: string, id: string) {
      const [row] = await executor
        .select()
        .from(hrShifts)
        .where(and(eq(hrShifts.companyId, companyId), eq(hrShifts.id, id)))
        .limit(1);
      return row ?? null;
    },

    async findShiftByCode(companyId: string, code: string) {
      const [row] = await executor
        .select()
        .from(hrShifts)
        .where(and(eq(hrShifts.companyId, companyId), eq(hrShifts.code, code)))
        .limit(1);
      return row ?? null;
    },

    async clearDefaultShift(companyId: string, excludeId?: string) {
      const conditions = [
        eq(hrShifts.companyId, companyId),
        eq(hrShifts.isDefault, true),
      ];
      if (excludeId) {
        conditions.push(ne(hrShifts.id, excludeId));
      }
      await executor
        .update(hrShifts)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(and(...conditions));
    },

    async createShift(input: typeof hrShifts.$inferInsert) {
      const [row] = await executor.insert(hrShifts).values(input).returning();
      return row!;
    },

    async updateShift(
      companyId: string,
      id: string,
      expectedVersion: number,
      patch: Partial<typeof hrShifts.$inferInsert>,
      now: Date,
    ) {
      const [row] = await executor
        .update(hrShifts)
        .set({
          ...patch,
          rowVersion: expectedVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(hrShifts.companyId, companyId),
            eq(hrShifts.id, id),
            eq(hrShifts.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async countActiveEmployeesInShift(companyId: string, shiftId: string): Promise<number> {
      const [row] = await executor
        .select({ total: count() })
        .from(hrEmployees)
        .where(
          and(
            eq(hrEmployees.companyId, companyId),
            eq(hrEmployees.defaultShiftId, shiftId),
            ne(hrEmployees.employmentStatus, 'exited'),
          ),
        );
      return Number(row?.total ?? 0);
    },

    async listActiveBranches(companyId: string) {
      return executor
        .select({
          id: branches.id,
          code: branches.code,
          name: branches.name,
        })
        .from(branches)
        .where(and(eq(branches.companyId, companyId), eq(branches.isActive, true)))
        .orderBy(asc(branches.name));
    },

    async findActiveBranch(companyId: string, branchId: string) {
      const [row] = await executor
        .select({
          id: branches.id,
          code: branches.code,
          name: branches.name,
          isActive: branches.isActive,
        })
        .from(branches)
        .where(and(eq(branches.companyId, companyId), eq(branches.id, branchId)))
        .limit(1);
      return row ?? null;
    },

    // ---- Users (Linking) ----
    async findCompanyUser(companyId: string, userId: string) {
      const [row] = await executor
        .select({
          id: users.id,
          companyId: users.companyId,
          employeeCode: users.employeeCode,
          name: users.name,
          email: users.email,
          status: users.status,
          disabledAt: users.disabledAt,
        })
        .from(users)
        .where(and(eq(users.companyId, companyId), eq(users.id, userId)))
        .limit(1);
      return row ?? null;
    },

    async listLinkableUsers(
      companyId: string,
      options: { search?: string; includeEmployeeId?: string } = {},
    ) {
      const linkedCondition = options.includeEmployeeId
        ? and(
            eq(hrEmployees.companyId, companyId),
            eq(hrEmployees.userId, users.id),
            ne(hrEmployees.id, options.includeEmployeeId),
          )
        : and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.userId, users.id));

      const conditions = [
        eq(users.companyId, companyId),
        eq(users.status, 'active'),
        isNull(users.disabledAt),
        notExists(executor.select({ id: hrEmployees.id }).from(hrEmployees).where(linkedCondition)),
      ];

      if (options.search) {
        conditions.push(
          or(
            ilike(users.name, `%${options.search}%`),
            ilike(users.email, `%${options.search}%`),
            ilike(users.employeeCode, `%${options.search}%`),
          )!,
        );
      }

      return executor
        .select({
          id: users.id,
          employeeCode: users.employeeCode,
          name: users.name,
          email: users.email,
          status: users.status,
        })
        .from(users)
        .where(and(...conditions))
        .orderBy(asc(users.name), asc(users.email));
    },

    // ---- Employees ----
    async listEmployees(companyId: string, query: HrEmployeeListQuery) {
      const manager = alias(hrEmployees, 'manager');
      const conditions = [eq(hrEmployees.companyId, companyId)];

      if (query.search) {
        const pattern = `%${query.search}%`;
        conditions.push(
          or(
            ilike(hrEmployees.employeeCode, pattern),
            ilike(hrEmployees.fullName, pattern),
            ilike(hrEmployees.biometricUserId, pattern),
            ilike(hrEmployees.workEmail, pattern),
            ilike(hrEmployees.phone, pattern),
          )!,
        );
      }
      if (query.employmentStatus) {
        conditions.push(eq(hrEmployees.employmentStatus, query.employmentStatus));
      }
      if (query.employmentType) {
        conditions.push(eq(hrEmployees.employmentType, query.employmentType));
      }
      if (query.departmentId) {
        conditions.push(eq(hrEmployees.departmentId, query.departmentId));
      }
      if (query.designationId) {
        conditions.push(eq(hrEmployees.designationId, query.designationId));
      }
      if (query.branchId) {
        conditions.push(eq(hrEmployees.branchId, query.branchId));
      }
      if (query.defaultShiftId) {
        conditions.push(eq(hrEmployees.defaultShiftId, query.defaultShiftId));
      }
      if (query.hasLoginAccount !== undefined) {
        conditions.push(
          query.hasLoginAccount ? isNotNull(hrEmployees.userId) : isNull(hrEmployees.userId),
        );
      }
      if (query.bankVerificationStatus) {
        conditions.push(eq(hrEmployees.bankVerificationStatus, query.bankVerificationStatus));
      }

      const sortColumn =
        query.sort === 'employeeCode'
          ? hrEmployees.employeeCode
          : query.sort === 'joiningDate'
            ? hrEmployees.joiningDate
            : query.sort === 'employmentStatus'
              ? hrEmployees.employmentStatus
              : query.sort === 'updatedAt'
                ? hrEmployees.updatedAt
                : hrEmployees.fullName;
      const orderExpr = query.direction === 'desc' ? desc(sortColumn) : asc(sortColumn);
      const offset = (query.page - 1) * query.pageSize;

      const [totalResult, rows] = await Promise.all([
        executor
          .select({ total: count() })
          .from(hrEmployees)
          .where(and(...conditions)),
        executor
          .select({
            id: hrEmployees.id,
            companyId: hrEmployees.companyId,
            userId: hrEmployees.userId,
            employeeCode: hrEmployees.employeeCode,
            biometricUserId: hrEmployees.biometricUserId,
            fullName: hrEmployees.fullName,
            workEmail: hrEmployees.workEmail,
            phone: hrEmployees.phone,
            branchId: hrEmployees.branchId,
            branchCode: branches.code,
            branchName: branches.name,
            departmentId: hrEmployees.departmentId,
            departmentCode: hrDepartments.code,
            departmentName: hrDepartments.name,
            designationId: hrEmployees.designationId,
            designationCode: hrDesignations.code,
            designationName: hrDesignations.name,
            reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId,
            reportingManagerCode: manager.employeeCode,
            reportingManagerName: manager.fullName,
            defaultShiftId: hrEmployees.defaultShiftId,
            defaultShiftCode: hrShifts.code,
            defaultShiftName: hrShifts.name,
            employmentType: hrEmployees.employmentType,
            employmentStatus: hrEmployees.employmentStatus,
            joiningDate: hrEmployees.joiningDate,
            resignationDate: hrEmployees.resignationDate,
            exitDate: hrEmployees.exitDate,
            bankVerificationStatus: hrEmployees.bankVerificationStatus,
            rowVersion: hrEmployees.rowVersion,
            createdAt: hrEmployees.createdAt,
            updatedAt: hrEmployees.updatedAt,
            linkedUserEmployeeCode: users.employeeCode,
            linkedUserStatus: users.status,
            linkedUserRowVersion: users.rowVersion,
            linkedUserDisabledAt: users.disabledAt,
            linkedUserEmail: users.email,
            linkedUserName: users.name,
          })
          .from(hrEmployees)
          .leftJoin(users, eq(users.id, hrEmployees.userId))
          .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
          .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
          .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
          .leftJoin(hrShifts, eq(hrShifts.id, hrEmployees.defaultShiftId))
          .leftJoin(manager, eq(manager.id, hrEmployees.reportingManagerEmployeeId))
          .where(and(...conditions))
          .orderBy(orderExpr, asc(hrEmployees.id))
          .limit(query.pageSize)
          .offset(offset),
      ]);

      return {
        items: rows,
        total: Number(totalResult[0]?.total ?? 0),
      };
    },

    async findEmployeeById(companyId: string, id: string) {
      const [row] = await executor
        .select()
        .from(hrEmployees)
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.id, id)))
        .limit(1);
      return row ?? null;
    },

    async findEmployeeDetail(companyId: string, id: string) {
      const manager = alias(hrEmployees, 'manager');
      const bankUpdatedBy = alias(users, 'bank_updated_by');
      const bankVerifiedBy = alias(users, 'bank_verified_by');
      const [row] = await executor
        .select({
          employee: hrEmployees,
          branchCode: branches.code,
          branchName: branches.name,
          departmentCode: hrDepartments.code,
          departmentName: hrDepartments.name,
          designationCode: hrDesignations.code,
          designationName: hrDesignations.name,
          defaultShiftCode: hrShifts.code,
          defaultShiftName: hrShifts.name,
          reportingManagerCode: manager.employeeCode,
          reportingManagerName: manager.fullName,
          linkedUserEmployeeCode: users.employeeCode,
          linkedUserRowVersion: users.rowVersion,
          linkedUserName: users.name,
          linkedUserEmail: users.email,
          linkedUserStatus: users.status,
          linkedUserDisabledAt: users.disabledAt,
          bankUpdatedByName: bankUpdatedBy.name,
          bankVerifiedByName: bankVerifiedBy.name,
        })
        .from(hrEmployees)
        .leftJoin(users, eq(users.id, hrEmployees.userId))
        .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .leftJoin(hrShifts, eq(hrShifts.id, hrEmployees.defaultShiftId))
        .leftJoin(manager, eq(manager.id, hrEmployees.reportingManagerEmployeeId))
        .leftJoin(bankUpdatedBy, eq(bankUpdatedBy.id, hrEmployees.bankUpdatedByUserId))
        .leftJoin(bankVerifiedBy, eq(bankVerifiedBy.id, hrEmployees.bankVerifiedByUserId))
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.id, id)))
        .limit(1);
      return row ?? null;
    },

    async findEmployeeDetailByUserId(companyId: string, userId: string) {
      const manager = alias(hrEmployees, 'manager');
      const [row] = await executor
        .select({
          employee: hrEmployees,
          branchCode: branches.code,
          branchName: branches.name,
          departmentCode: hrDepartments.code,
          departmentName: hrDepartments.name,
          designationCode: hrDesignations.code,
          designationName: hrDesignations.name,
          defaultShiftCode: hrShifts.code,
          defaultShiftName: hrShifts.name,
          reportingManagerCode: manager.employeeCode,
          reportingManagerName: manager.fullName,
          linkedUserEmployeeCode: users.employeeCode,
          linkedUserRowVersion: users.rowVersion,
          linkedUserName: users.name,
          linkedUserEmail: users.email,
          linkedUserStatus: users.status,
          linkedUserDisabledAt: users.disabledAt,
        })
        .from(hrEmployees)
        .leftJoin(users, eq(users.id, hrEmployees.userId))
        .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
        .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
        .leftJoin(hrDesignations, eq(hrDesignations.id, hrEmployees.designationId))
        .leftJoin(hrShifts, eq(hrShifts.id, hrEmployees.defaultShiftId))
        .leftJoin(manager, eq(manager.id, hrEmployees.reportingManagerEmployeeId))
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.userId, userId)))
        .limit(1);
      return row ?? null;
    },

    async findEmployeeByCode(companyId: string, employeeCode: string, excludeId?: string) {
      const conditions = [
        eq(hrEmployees.companyId, companyId),
        eq(hrEmployees.employeeCode, employeeCode),
      ];
      if (excludeId) {
        conditions.push(ne(hrEmployees.id, excludeId));
      }
      const [row] = await executor
        .select()
        .from(hrEmployees)
        .where(and(...conditions))
        .limit(1);
      return row ?? null;
    },

    async findEmployeeByUserId(companyId: string, userId: string, excludeId?: string) {
      const conditions = [eq(hrEmployees.companyId, companyId), eq(hrEmployees.userId, userId)];
      if (excludeId) {
        conditions.push(ne(hrEmployees.id, excludeId));
      }
      const [row] = await executor
        .select()
        .from(hrEmployees)
        .where(and(...conditions))
        .limit(1);
      return row ?? null;
    },

    async findEmployeeByBiometricUserId(
      companyId: string,
      biometricUserId: string,
      excludeId?: string,
    ) {
      const conditions = [
        eq(hrEmployees.companyId, companyId),
        eq(hrEmployees.biometricUserId, biometricUserId),
      ];
      if (excludeId) {
        conditions.push(ne(hrEmployees.id, excludeId));
      }
      const [row] = await executor
        .select({
          id: hrEmployees.id,
          employeeCode: hrEmployees.employeeCode,
          fullName: hrEmployees.fullName,
          employmentStatus: hrEmployees.employmentStatus,
        })
        .from(hrEmployees)
        .where(and(...conditions))
        .limit(1);
      return row ?? null;
    },

    async createEmployee(input: typeof hrEmployees.$inferInsert) {
      const [row] = await executor.insert(hrEmployees).values(input).returning();
      return row!;
    },

    async updateEmployee(
      companyId: string,
      id: string,
      expectedVersion: number,
      patch: Partial<typeof hrEmployees.$inferInsert>,
      now: Date,
    ) {
      const [row] = await executor
        .update(hrEmployees)
        .set({
          ...patch,
          rowVersion: expectedVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(hrEmployees.companyId, companyId),
            eq(hrEmployees.id, id),
            eq(hrEmployees.rowVersion, expectedVersion),
          ),
        )
        .returning();
      return row ?? null;
    },

    async acquireManagerGraphLock(
      tx: Parameters<Parameters<Database['transaction']>[0]>[0],
      companyId: string,
    ) {
      const lockKey = `hr-manager-graph:${companyId}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
    },

    async findManagerParentId(companyId: string, employeeId: string): Promise<string | null> {
      const [row] = await executor
        .select({ reportingManagerEmployeeId: hrEmployees.reportingManagerEmployeeId })
        .from(hrEmployees)
        .where(and(eq(hrEmployees.companyId, companyId), eq(hrEmployees.id, employeeId)))
        .limit(1);
      return row?.reportingManagerEmployeeId ?? null;
    },

    async verifyEmployeeBank(
      companyId: string,
      id: string,
      verifiedByUserId: string,
      verifiedAt: Date,
    ) {
      const [row] = await executor
        .update(hrEmployees)
        .set({
          bankVerificationStatus: 'verified',
          bankVerifiedByUserId: verifiedByUserId,
          bankVerifiedAt: verifiedAt,
          updatedByUserId: verifiedByUserId,
          rowVersion: sql`${hrEmployees.rowVersion} + 1`,
          updatedAt: verifiedAt,
        })
        .where(
          and(
            eq(hrEmployees.companyId, companyId),
            eq(hrEmployees.id, id),
            eq(hrEmployees.bankVerificationStatus, 'pending_verification'),
          ),
        )
        .returning();
      return row ?? null;
    },

    // ---- Documents ----
    async listEmployeeDocuments(companyId: string, employeeId: string, includeArchived = false) {
      const conditions = [
        eq(hrEmployeeDocuments.companyId, companyId),
        eq(hrEmployeeDocuments.employeeId, employeeId),
      ];
      if (!includeArchived) {
        conditions.push(eq(hrEmployeeDocuments.isArchived, false));
      }
      return executor
        .select({
          id: hrEmployeeDocuments.id,
          companyId: hrEmployeeDocuments.companyId,
          employeeId: hrEmployeeDocuments.employeeId,
          documentType: hrEmployeeDocuments.documentType,
          title: hrEmployeeDocuments.title,
          originalName: hrEmployeeDocuments.originalName,
          mimeType: hrEmployeeDocuments.mimeType,
          sizeBytes: hrEmployeeDocuments.sizeBytes,
          checksumSha256: hrEmployeeDocuments.checksumSha256,
          issuedDate: hrEmployeeDocuments.issuedDate,
          expiryDate: hrEmployeeDocuments.expiryDate,
          isArchived: hrEmployeeDocuments.isArchived,
          uploadedByUserId: hrEmployeeDocuments.uploadedByUserId,
          uploadedByName: users.name,
          createdAt: hrEmployeeDocuments.createdAt,
        })
        .from(hrEmployeeDocuments)
        .leftJoin(users, eq(users.id, hrEmployeeDocuments.uploadedByUserId))
        .where(and(...conditions))
        .orderBy(desc(hrEmployeeDocuments.createdAt));
    },

    async findActiveDocumentByChecksum(
      companyId: string,
      employeeId: string,
      checksumSha256: string,
    ) {
      const [row] = await executor
        .select({ id: hrEmployeeDocuments.id })
        .from(hrEmployeeDocuments)
        .where(
          and(
            eq(hrEmployeeDocuments.companyId, companyId),
            eq(hrEmployeeDocuments.employeeId, employeeId),
            eq(hrEmployeeDocuments.checksumSha256, checksumSha256),
            eq(hrEmployeeDocuments.isArchived, false),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async findEmployeeDocument(companyId: string, employeeId: string, documentId: string) {
      const [row] = await executor
        .select()
        .from(hrEmployeeDocuments)
        .where(
          and(
            eq(hrEmployeeDocuments.companyId, companyId),
            eq(hrEmployeeDocuments.employeeId, employeeId),
            eq(hrEmployeeDocuments.id, documentId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async createEmployeeDocument(input: typeof hrEmployeeDocuments.$inferInsert) {
      const [row] = await executor.insert(hrEmployeeDocuments).values(input).returning();
      return row!;
    },

    async archiveEmployeeDocument(companyId: string, employeeId: string, documentId: string) {
      const [row] = await executor
        .update(hrEmployeeDocuments)
        .set({ isArchived: true })
        .where(
          and(
            eq(hrEmployeeDocuments.companyId, companyId),
            eq(hrEmployeeDocuments.employeeId, employeeId),
            eq(hrEmployeeDocuments.id, documentId),
            eq(hrEmployeeDocuments.isArchived, false),
          ),
        )
        .returning();
      return row ?? null;
    },
  };
}
