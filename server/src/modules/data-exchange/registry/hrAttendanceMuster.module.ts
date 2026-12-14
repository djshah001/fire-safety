import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { Database, DatabaseExecutor } from '../../../infrastructure/database/db.js';
import type { HrDailyAttendanceStatus } from '../../../infrastructure/database/schema/hr.js';
import { AttendanceService } from '../../hr/attendance.service.js';
import { getIstCalendarParts } from '../../hr/attendance.calculator.js';
import { optionalTrimmedText, XLSX_MIME_TYPE } from '../dataExchange.schema.js';
import type { DataExchangeModuleDefinition } from '../dataExchange.types.js';
import { neutralizeSpreadsheetCell } from '../utils/excel-builder.js';

const exportMusterFilterSchema = z.object({
  year: z.preprocess(
    (v) => (v === undefined || v === '' ? getIstCalendarParts(new Date()).year : Number(v)),
    z.number().int().min(2020).max(2100),
  ),
  month: z.preprocess(
    (v) => (v === undefined || v === '' ? getIstCalendarParts(new Date()).month : Number(v)),
    z.number().int().min(1).max(12),
  ),
  branchId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  search: optionalTrimmedText(100),
  scope: z.enum(['all', 'team']).optional().default('all'),
});

const placeholderRowSchema = z.object({
  employeeCode: z.string(),
});

function statusToMusterCode(
  status: HrDailyAttendanceStatus | null,
  workedOnHoliday: boolean,
  workedOnWeekOff: boolean,
  leaveDayFraction = '0.0',
): string {
  if (!status && leaveDayFraction === '0.5') return '0.5L';
  if (!status) return '';
  let base = '';
  switch (status) {
    case 'present':
      base = 'P';
      break;
    case 'half_day':
      base = 'HD';
      break;
    case 'absent':
      base = 'A';
      break;
    case 'in_progress':
      base = 'IP';
      break;
    case 'on_leave':
      base = 'L';
      break;
    case 'holiday':
      base = 'H';
      break;
    case 'week_off':
      base = 'WO';
      break;
    case 'on_duty':
      base = 'OD';
      break;
    case 'missed_punch':
      base = 'MP';
      break;
  }
  if (workedOnHoliday) return `${base}*H`;
  if (workedOnWeekOff) return `${base}*WO`;
  if (leaveDayFraction === '0.5' && status !== 'on_leave') return `${base}+0.5L`;
  return base;
}

export const hrAttendanceMusterDataExchangeModule: DataExchangeModuleDefinition<
  typeof placeholderRowSchema,
  typeof exportMusterFilterSchema
> = {
  moduleKey: 'hr-attendance-muster',
  moduleGate: 'hr',
  displayName: 'Monthly Attendance Muster',
  sheetName: 'Monthly Muster',
  fileNamePrefix: 'hr-attendance-muster',
  uniqueKeyLabel: 'Employee Code',
  supportsImport: false,
  exportPermission: 'hr.attendance.export',
  importPermission: 'hr.attendance.export',
  hasPricingGrant: () => false,
  importSchema: placeholderRowSchema,
  exportFilterSchema: exportMusterFilterSchema,
  columns: [
    {
      field: 'employeeCode',
      header: 'Employee Code',
      width: 18,
      textFormat: true,
      exampleValue: 'EMP-001',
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
    filters,
    response: Response,
  ) {
    const svc = new AttendanceService(executor as Database);
    const muster = await svc.getMuster(principal, filters);
    const ym = muster.period.yearMonth;
    const fileName = `hr-attendance-muster-export-${ym}.xlsx`;

    response.status(200);
    response.setHeader('Content-Type', XLSX_MIME_TYPE);
    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: response,
      useStyles: true,
      useSharedStrings: true,
    });

    const sheet = workbook.addWorksheet(`Muster ${ym}`, {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }],
    });

    const dayColumns = muster.period.dates.map((d) => ({
      header: d.slice(8),
      key: `day_${d}`,
      width: 7,
    }));

    const cols = [
      { header: 'Employee Code', key: 'employeeCode', width: 16, style: { numFmt: '@' } },
      { header: 'Employee Name', key: 'fullName', width: 24 },
      { header: 'Department', key: 'department', width: 18 },
      { header: 'Branch', key: 'branch', width: 18 },
      { header: 'Shift', key: 'shift', width: 14 },
      ...dayColumns,
      { header: 'Present', key: 'presentDays', width: 10 },
      { header: 'Half Day', key: 'halfDays', width: 10 },
      { header: 'Absent', key: 'absentDays', width: 10 },
      { header: 'In Progress', key: 'inProgressDays', width: 11 },
      { header: 'Missed Punch', key: 'missedPunchDays', width: 13 },
      { header: 'On Leave', key: 'onLeaveDays', width: 10 },
      { header: 'On Duty', key: 'onDutyDays', width: 10 },
      { header: 'Holiday', key: 'holidayDays', width: 10 },
      { header: 'Week Off', key: 'weekOffDays', width: 10 },
      { header: 'Late Marks', key: 'lateCount', width: 11 },
      { header: 'Late Penalty Days', key: 'lateMarkPenaltyDays', width: 16 },
      { header: 'Worked Holiday', key: 'workedOnHolidayDays', width: 15 },
      { header: 'Worked Week Off', key: 'workedOnWeekOffDays', width: 16 },
      { header: 'Worked Hours', key: 'totalWorkedHours', width: 14 },
      { header: 'Overtime Hours', key: 'totalOvertimeHours', width: 15 },
    ];

    sheet.columns = cols;
    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    headerRow.height = 22;
    headerRow.commit();

    for (const row of muster.employees) {
      const cells: Array<string | number> = [
        neutralizeSpreadsheetCell(row.employee.employeeCode),
        neutralizeSpreadsheetCell(row.employee.fullName),
        neutralizeSpreadsheetCell(row.employee.departmentName ?? ''),
        neutralizeSpreadsheetCell(row.employee.branchName ?? ''),
        neutralizeSpreadsheetCell(row.employee.shiftCode),
      ];

      for (const d of muster.period.dates) {
        const cell = row.days[d];
        cells.push(
          cell
            ? neutralizeSpreadsheetCell(
                statusToMusterCode(
                  cell.status,
                  cell.workedOnHoliday,
                  cell.workedOnWeekOff,
                  cell.leaveDayFraction,
                ),
              )
            : '',
        );
      }

      cells.push(
        row.summary.presentDays,
        row.summary.halfDays,
        row.summary.absentDays,
        row.summary.inProgressDays,
        row.summary.missedPunchDays,
        row.summary.onLeaveDays,
        row.summary.onDutyDays,
        row.summary.holidayDays,
        row.summary.weekOffDays,
        row.summary.lateCount,
        row.summary.lateMarkPenaltyDays,
        row.summary.workedOnHolidayDays,
        row.summary.workedOnWeekOffDays,
        Number((row.summary.totalWorkedMinutes / 60).toFixed(2)),
        Number((row.summary.totalOvertimeMinutes / 60).toFixed(2)),
      );

      const added = sheet.addRow(cells);
      added.getCell(1).numFmt = '@';
      added.commit();
    }

    await workbook.commit();
  },
};
