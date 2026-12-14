import type { Response } from 'express';
import { and, asc, eq, gte, ilike, lte, or, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { ForbiddenError } from '../../../core/errors/appError.js';
import { isAdministrator } from '../../../core/security/administrator.js';
import type { DatabaseExecutor } from '../../../infrastructure/database/db.js';
import {
  branches,
  hrDepartments,
  hrEmployees,
  hrLeaveRequests,
  hrLeaveTypes,
  users,
} from '../../../infrastructure/database/schema/index.js';
import { hasPermission } from '../../auth/auth.middleware.js';
import { getIstCalendarParts } from '../../hr/attendance.calculator.js';
import { createLeaveRepository } from '../../hr/leave.repository.js';
import { optionalTrimmedText, XLSX_MIME_TYPE } from '../dataExchange.schema.js';
import type { DataExchangeModuleDefinition } from '../dataExchange.types.js';
import { neutralizeSpreadsheetCell } from '../utils/excel-builder.js';

const exportLeaveRegisterFilterSchema = z.object({
  year: z.preprocess(
    (v) => (v === undefined || v === '' ? getIstCalendarParts(new Date()).year : Number(v)),
    z.number().int().min(2020).max(2100),
  ),
  month: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : Number(v)),
    z.number().int().min(1).max(12).optional(),
  ),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled', 'revoked']).optional(),
  departmentId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  search: optionalTrimmedText(100),
  scope: z.enum(['all', 'team']).optional().default('all'),
});

const placeholderRowSchema = z.object({
  requestNumber: z.string(),
});

export const hrLeaveRegisterDataExchangeModule: DataExchangeModuleDefinition<
  typeof placeholderRowSchema,
  typeof exportLeaveRegisterFilterSchema
> = {
  moduleKey: 'hr-leave-register',
  moduleGate: 'hr',
  displayName: 'HR Leave Register',
  sheetName: 'Leave Register',
  fileNamePrefix: 'hr-leave-register',
  uniqueKeyLabel: 'Leave Request Number',
  supportsImport: false,
  exportPermission: 'hr.leave.export',
  importPermission: 'hr.leave.export',
  hasPricingGrant: () => false,
  importSchema: placeholderRowSchema,
  exportFilterSchema: exportLeaveRegisterFilterSchema,
  columns: [
    {
      field: 'requestNumber',
      header: 'Request Number',
      width: 20,
      textFormat: true,
      exampleValue: 'LRQ-2026-00001',
    },
  ],

  async loadLookups() {
    return {};
  },

  async validateBatch() {
    return { errors: [], prepared: [] };
  },

  async commitRow() {
    return 'updated';
  },

  async exportRows() {
    return [];
  },

  async streamCustomExport(
    executor: DatabaseExecutor,
    principal,
    rawFilters,
    response: Response,
  ) {
    const filters = exportLeaveRegisterFilterSchema.parse(rawFilters ?? {});
    const isAdmin = isAdministrator(principal);
    const canManage = hasPermission(principal, 'hr.leave.manage') || isAdmin;
    const canReadAll = canManage || hasPermission(principal, 'hr.leave.read');
    const canTeam = hasPermission(principal, 'hr.leave.team.read') || hasPermission(principal, 'hr.leave.approve');

    if (filters.scope === 'all' && !canReadAll) {
      throw new ForbiddenError('Company-wide leave register export requires hr.leave.read.');
    }
    if (filters.scope === 'team' && !canTeam && !canReadAll) {
      throw new ForbiddenError('Team leave register export requires hr.leave.team.read.');
    }

    let managerEmpId: string | null = null;
    if (filters.scope === 'team' && !canReadAll) {
      const callerEmp = await createLeaveRepository(executor).findEmployeeByUserId(
        principal.companyId,
        principal.userId,
      );
      managerEmpId = callerEmp?.id ?? '__unlinked__';
    }

    const conditions = [
      eq(hrLeaveRequests.companyId, principal.companyId),
      eq(hrLeaveRequests.leaveYear, filters.year),
    ];
    if (filters.month) {
      const daysInMonth = new Date(Date.UTC(filters.year, filters.month, 0)).getUTCDate();
      const ym = `${filters.year}-${String(filters.month).padStart(2, '0')}`;
      const fromDate = `${ym}-01`;
      const toDate = `${ym}-${String(daysInMonth).padStart(2, '0')}`;
      conditions.push(lte(hrLeaveRequests.startDate, toDate));
      conditions.push(gte(hrLeaveRequests.endDate, fromDate));
    }
    if (filters.status) {
      conditions.push(eq(hrLeaveRequests.status, filters.status));
    }
    if (filters.departmentId) {
      conditions.push(eq(hrEmployees.departmentId, filters.departmentId));
    }
    if (filters.branchId) {
      conditions.push(eq(hrEmployees.branchId, filters.branchId));
    }
    if (managerEmpId) {
      conditions.push(eq(hrEmployees.reportingManagerEmployeeId, managerEmpId));
    }
    if (filters.search) {
      const q = `%${filters.search}%`;
      conditions.push(
        or(
          ilike(hrLeaveRequests.requestNumber, q),
          ilike(hrEmployees.employeeCode, q),
          ilike(hrEmployees.fullName, q),
        ) ?? sql`true`,
      );
    }

    const rows =
      managerEmpId === '__unlinked__'
        ? []
        : await executor
            .select({
              requestNumber: hrLeaveRequests.requestNumber,
              employeeCode: hrEmployees.employeeCode,
              employeeName: hrEmployees.fullName,
              departmentName: hrDepartments.name,
              branchName: branches.name,
              leaveTypeCode: hrLeaveTypes.code,
              leaveTypeName: hrLeaveTypes.name,
              isPaid: hrLeaveTypes.isPaid,
              startDate: hrLeaveRequests.startDate,
              endDate: hrLeaveRequests.endDate,
              startSession: hrLeaveRequests.startSession,
              endSession: hrLeaveRequests.endSession,
              totalDays: hrLeaveRequests.totalDays,
              sandwichedDays: hrLeaveRequests.sandwichedDays,
              status: hrLeaveRequests.status,
              hasAttachment: sql<boolean>`(${hrLeaveRequests.attachmentStorageName} IS NOT NULL)`,
              reason: hrLeaveRequests.reason,
              decidedByName: users.name,
              decidedAt: hrLeaveRequests.decidedAt,
              decisionReason: hrLeaveRequests.decisionReason,
              revokeReason: hrLeaveRequests.revokeReason,
            })
            .from(hrLeaveRequests)
            .innerJoin(hrEmployees, eq(hrEmployees.id, hrLeaveRequests.employeeId))
            .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaveRequests.leaveTypeId))
            .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
            .leftJoin(branches, eq(branches.id, hrEmployees.branchId))
            .leftJoin(users, eq(users.id, hrLeaveRequests.decidedByUserId))
            .where(and(...conditions))
            .orderBy(asc(hrLeaveRequests.startDate), asc(hrLeaveRequests.requestNumber));

    // Health-data privacy: omit free-text reason column unless principal holds hr.leave.manage or is admin
    const includeReason = canManage;
    const suffix = filters.month
      ? `${filters.year}-${String(filters.month).padStart(2, '0')}`
      : String(filters.year);
    const fileName = `hr-leave-register-export-${suffix}.xlsx`;

    response.status(200);
    response.setHeader('Content-Type', XLSX_MIME_TYPE);
    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: response,
      useStyles: true,
      useSharedStrings: true,
    });

    const sheet = workbook.addWorksheet(`Leave Register ${suffix}`, {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }],
    });

    const cols = [
      { header: 'Request Number', key: 'requestNumber', width: 18 },
      { header: 'Employee Code', key: 'employeeCode', width: 16, style: { numFmt: '@' } },
      { header: 'Employee Name', key: 'employeeName', width: 24 },
      { header: 'Department', key: 'department', width: 18 },
      { header: 'Branch', key: 'branch', width: 18 },
      { header: 'Leave Type', key: 'leaveTypeCode', width: 14 },
      { header: 'Leave Type Name', key: 'leaveTypeName', width: 20 },
      { header: 'Paid', key: 'isPaid', width: 8 },
      { header: 'Start Date', key: 'startDate', width: 14 },
      { header: 'End Date', key: 'endDate', width: 14 },
      { header: 'Start Session', key: 'startSession', width: 14 },
      { header: 'End Session', key: 'endSession', width: 14 },
      { header: 'Total Days', key: 'totalDays', width: 12 },
      { header: 'Sandwiched Days', key: 'sandwichedDays', width: 16 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Attachment On File', key: 'hasAttachment', width: 18 },
      ...(includeReason ? [{ header: 'Reason', key: 'reason', width: 32 }] : []),
      { header: 'Decided By', key: 'decidedByName', width: 20 },
      { header: 'Decision / Revoke Note', key: 'note', width: 28 },
    ];

    sheet.columns = cols;
    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    headerRow.height = 22;
    headerRow.commit();

    for (const r of rows) {
      const cells: Array<string | number> = [
        neutralizeSpreadsheetCell(r.requestNumber),
        neutralizeSpreadsheetCell(r.employeeCode),
        neutralizeSpreadsheetCell(r.employeeName),
        neutralizeSpreadsheetCell(r.departmentName ?? ''),
        neutralizeSpreadsheetCell(r.branchName ?? ''),
        neutralizeSpreadsheetCell(r.leaveTypeCode),
        neutralizeSpreadsheetCell(r.leaveTypeName),
        r.isPaid ? 'Yes' : 'No',
        r.startDate,
        r.endDate,
        r.startSession,
        r.endSession,
        Number(r.totalDays),
        Number(r.sandwichedDays),
        r.status,
        r.hasAttachment ? 'Yes' : 'No',
        ...(includeReason ? [neutralizeSpreadsheetCell(r.reason)] : []),
        neutralizeSpreadsheetCell(r.decidedByName ?? ''),
        neutralizeSpreadsheetCell(r.revokeReason ?? r.decisionReason ?? ''),
      ];
      const added = sheet.addRow(cells);
      added.getCell(2).numFmt = '@';
      added.commit();
    }

    await workbook.commit();
  },
};
