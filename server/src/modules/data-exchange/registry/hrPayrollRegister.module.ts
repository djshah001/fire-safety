import type { Response } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { ForbiddenError } from '../../../core/errors/appError.js';
import { isAdministrator } from '../../../core/security/administrator.js';
import type { DatabaseExecutor } from '../../../infrastructure/database/db.js';
import {
  hrDepartments,
  hrEmployees,
  hrPayrollLines,
  hrPayrollRuns,
} from '../../../infrastructure/database/schema/hr.js';
import { hasPermission } from '../../auth/auth.middleware.js';
import { getIstCalendarParts } from '../../hr/attendance.calculator.js';
import { recordAuditEvent } from '../../platform/auditWriter.js';
import { XLSX_MIME_TYPE } from '../dataExchange.schema.js';
import type { DataExchangeModuleDefinition } from '../dataExchange.types.js';
import { neutralizeSpreadsheetCell } from '../utils/excel-builder.js';

const exportPayrollRegisterFilterSchema = z.object({
  year: z.preprocess(
    (v) => (v === undefined || v === '' ? getIstCalendarParts(new Date()).year : Number(v)),
    z.number().int().min(2020).max(2100),
  ),
  month: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : Number(v)),
    z.number().int().min(1).max(12).optional(),
  ),
  runId: z.string().uuid().optional(),
  status: z.enum(['draft', 'submitted', 'approved', 'paid', 'cancelled']).optional(),
});

const placeholderRowSchema = z.object({
  runNumber: z.string(),
});

export const hrPayrollRegisterDataExchangeModule: DataExchangeModuleDefinition<
  typeof placeholderRowSchema,
  typeof exportPayrollRegisterFilterSchema
> = {
  moduleKey: 'hr-payroll-register',
  moduleGate: 'hr',
  displayName: 'HR Payroll Register',
  sheetName: 'Payroll Register',
  fileNamePrefix: 'hr-payroll-register',
  uniqueKeyLabel: 'Run Number + Employee Code',
  supportsImport: false,
  exportPermission: 'hr.payroll.export',
  importPermission: 'hr.payroll.export',
  hasPricingGrant: () => false,
  importSchema: placeholderRowSchema,
  exportFilterSchema: exportPayrollRegisterFilterSchema,
  columns: [
    {
      field: 'runNumber',
      header: 'Run Number',
      width: 18,
      textFormat: true,
      exampleValue: 'PAY-2026-00001',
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
    requestId?: string,
  ) {
    if (!isAdministrator(principal) && !hasPermission(principal, 'hr.payroll.read')) {
      throw new ForbiddenError('Exporting the payroll register requires hr.payroll.read.');
    }

    const filters = exportPayrollRegisterFilterSchema.parse(rawFilters ?? {});
    const conditions = [eq(hrPayrollRuns.companyId, principal.companyId)];
    if (filters.runId) {
      conditions.push(eq(hrPayrollRuns.id, filters.runId));
    } else {
      conditions.push(eq(hrPayrollRuns.year, filters.year));
      if (filters.month) {
        conditions.push(eq(hrPayrollRuns.month, filters.month));
      }
    }
    if (filters.status) {
      conditions.push(eq(hrPayrollRuns.status, filters.status));
    }

    const rows = await executor
      .select({
        run: hrPayrollRuns,
        line: hrPayrollLines,
        employeeCode: hrEmployees.employeeCode,
        employeeName: hrEmployees.fullName,
        departmentName: hrDepartments.name,
      })
      .from(hrPayrollLines)
      .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayrollLines.payrollRunId))
      .innerJoin(hrEmployees, eq(hrEmployees.id, hrPayrollLines.employeeId))
      .leftJoin(hrDepartments, eq(hrDepartments.id, hrEmployees.departmentId))
      .where(and(...conditions))
      .orderBy(desc(hrPayrollRuns.year), desc(hrPayrollRuns.month), asc(hrEmployees.employeeCode));

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Fire Safety ERP';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Payroll Register', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    sheet.addRow([
      'Run Number',
      'Period',
      'Run Status',
      'Employee Code',
      'Employee Name',
      'Department',
      'Days in Month',
      'Employed Days',
      'Non-Employed Days',
      'Payable Days',
      'NCP Days (LOP)',
      'Paid Leave Days',
      'UAN',
      'Earned Basic',
      'Earned DA',
      'Earned HRA',
      'Earned Conveyance',
      'Earned Special',
      'Earned Other',
      'Overtime Pay',
      'Holiday Pay',
      'Week-Off Pay',
      'Positive Adjustments',
      'Gross Earnings',
      'EPF Wages',
      'EPS Wages',
      'EDLI Wages',
      'Emp EPF',
      'ESIC Wages',
      'Emp ESIC',
      'PT',
      'TDS',
      'Negative Adjustments',
      'Advance Recovery',
      'Total Deductions',
      'Net Pay',
      'Empr EPF',
      'Empr EPS',
      'Empr EDLI',
      'EPF Admin',
      'Empr ESIC',
      'Total Employer Contributions',
      'Payout Mode',
      'Bank Verification',
      'Masked Bank Account',
    ]);
    sheet.getRow(1).font = { bold: true };

    for (const r of rows) {
      const ym = `${r.run.year}-${String(r.run.month).padStart(2, '0')}`;
      sheet.addRow([
        neutralizeSpreadsheetCell(r.run.runNumber),
        ym,
        r.run.status,
        neutralizeSpreadsheetCell(r.line.employeeCodeSnapshot || r.employeeCode),
        neutralizeSpreadsheetCell(r.line.employeeNameSnapshot || r.employeeName),
        neutralizeSpreadsheetCell(r.line.departmentNameSnapshot ?? r.departmentName ?? ''),
        r.line.daysInMonth,
        r.line.employedDays,
        r.line.nonEmployedDays,
        Number(r.line.payableDays),
        Number(r.line.lopDays),
        Number(r.line.paidLeaveDays),
        neutralizeSpreadsheetCell(r.line.pfUanSnapshot ?? ''),
        Number(r.line.earnedBasic),
        Number(r.line.earnedDa),
        Number(r.line.earnedHra),
        Number(r.line.earnedConveyance),
        Number(r.line.earnedSpecial),
        Number(r.line.earnedOtherFixed),
        Number(r.line.overtimePay),
        Number(r.line.holidayWorkPay),
        Number(r.line.weekOffWorkPay),
        Number(r.line.positiveAdjustmentsTotal),
        Number(r.line.grossEarnings),
        Number(r.line.pfWages),
        Number(r.line.epsWages),
        Number(r.line.edliWages),
        Number(r.line.empEpf),
        Number(r.line.esicWages),
        Number(r.line.empEsic),
        Number(r.line.ptAmount),
        Number(r.line.tdsAmount),
        Number(r.line.negativeAdjustmentsTotal),
        Number(r.line.advanceRecoveryAmount),
        Number(r.line.totalDeductions),
        Number(r.line.netPay),
        Number(r.line.emprEpf),
        Number(r.line.emprEps),
        Number(r.line.emprEdli),
        Number(r.line.epfAdminCharges),
        Number(r.line.emprEsic),
        Number(r.line.totalEmployerContributions),
        r.line.payoutMode,
        r.line.bankVerificationStatusSnapshot,
        neutralizeSpreadsheetCell(r.line.bankMaskedSnapshot ?? ''),
      ]);
    }

    sheet.columns.forEach((col) => {
      col.width = 18;
    });

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    if (typeof executor.insert === 'function') {
      await recordAuditEvent(executor, {
        companyId: principal.companyId,
        actorUserId: principal.userId,
        action: 'hr.payroll.register_exported',
        targetType: 'hr_payroll_run',
        targetId: filters.runId ?? null,
        requestId: requestId ?? 'data-exchange-export',
        metadata: {
          module: 'hr-payroll-register',
          year: filters.year,
          month: filters.month ?? null,
          status: filters.status ?? null,
          exportedRowCount: rows.length,
        },
      });
    }
    const periodTag = filters.month
      ? `${filters.year}-${String(filters.month).padStart(2, '0')}`
      : String(filters.year);
    response.setHeader('Content-Type', XLSX_MIME_TYPE);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="hr-payroll-register-${periodTag}.xlsx"`,
    );
    response.send(buffer);
  },
};
