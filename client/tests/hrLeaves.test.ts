import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type AxiosAdapter, type AxiosResponse } from 'axios';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from '@/api/client';
import { DATA_EXCHANGE_MODULE_META } from '@/api/dataExchange';
import { hrMastersLookupsQuery } from '@/api/hr';
import { hrAttendanceMusterQuery, type MusterResponse } from '@/api/hrAttendance';
import {
  adjustLeaveBalance,
  decideLeaveRequest,
  hrLeaveRequestsQuery,
  hrLeaveTypesQuery,
  hrMyLeaveBalancesQuery,
  previewLeaveRequest,
  type HrLeaveRequestDto,
  type HrLeaveTypeDto,
} from '@/api/hrLeaves';
import { AttendanceMusterPage } from '@/features/hr/AttendanceMusterPage';
import { LeaveManagementPage } from '@/features/hr/LeaveManagementPage';
import { LeavePoliciesPage } from '@/features/hr/LeavePoliciesPage';
import { MyLeavesPage } from '@/features/hr/MyLeavesPage';

function getCurrentIstPeriod() {
  const istNow = new Date(Date.now() + 330 * 60_000);
  const year = istNow.getUTCFullYear();
  const month = istNow.getUTCMonth() + 1;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  return {
    year,
    month,
    yearMonth: `${year}-${pad2(month)}`,
    todayIst: `${year}-${pad2(month)}-${pad2(istNow.getUTCDate())}`,
  };
}

const SAMPLE_TYPES: HrLeaveTypeDto[] = [
  {
    id: 'lt-cl',
    companyId: 'co-1',
    code: 'CL',
    name: 'Casual Leave',
    description: 'Editable default',
    isPaid: true,
    annualQuotaDays: '12.0',
    allowHalfDay: true,
    allowNegativeBalance: false,
    includeSandwichedOffDays: false,
    maxCarryForwardDays: '0.0',
    maxConsecutiveDays: null,
    requiresDocumentAfterDays: null,
    isActive: true,
    rowVersion: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'lt-sl',
    companyId: 'co-1',
    code: 'SL',
    name: 'Sick Leave',
    description: 'Editable default',
    isPaid: true,
    annualQuotaDays: '6.0',
    allowHalfDay: true,
    allowNegativeBalance: false,
    includeSandwichedOffDays: false,
    maxCarryForwardDays: '0.0',
    maxConsecutiveDays: null,
    requiresDocumentAfterDays: '2.0',
    isActive: true,
    rowVersion: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

function makeSampleRequest(overrides?: Partial<HrLeaveRequestDto>): HrLeaveRequestDto {
  const { year } = getCurrentIstPeriod();
  return {
    id: 'lr-1',
    companyId: 'co-1',
    requestNumber: `LRQ-${year}-00001`,
    employeeId: 'emp-eng',
    employeeCode: 'ENG-01',
    employeeName: 'Rohan Engineer',
    employeeUserId: 'u-eng',
    departmentName: 'Execution',
    leaveTypeId: 'lt-sl',
    leaveTypeCode: 'SL',
    leaveTypeName: 'Sick Leave',
    isPaid: true,
    leaveYear: year,
    startDate: `${year}-05-12`,
    endDate: `${year}-05-14`,
    startSession: 'full',
    endSession: 'full',
    totalDays: '3.0',
    sandwichedDays: '0.0',
    status: 'pending',
    coveringUserId: null,
    coveringUserName: null,
    hasAttachment: true,
    attachmentOriginalName: 'medical-note.pdf',
    attachmentMimeType: 'application/pdf',
    attachmentSizeBytes: 1024,
    requiresDocument: true,
    reason: 'Seasonal flu rest',
    requestedByUserId: 'u-eng',
    requestedByName: 'Rohan Engineer',
    decidedByUserId: null,
    decidedByName: null,
    decisionReason: null,
    decidedAt: null,
    revokedByUserId: null,
    revokedByName: null,
    revokeReason: null,
    revokedAt: null,
    rowVersion: 1,
    createdAt: `${year}-05-10T05:00:00Z`,
    updatedAt: `${year}-05-10T05:00:00Z`,
    ...overrides,
  };
}

describe('HR Leave UI pages, Data Exchange meta, muster 0.5L overlay & API contracts', () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it('registers hr-leave-balances & hr-leave-register in Data Exchange meta and dispatches leave API payloads', async () => {
    expect(DATA_EXCHANGE_MODULE_META['hr-leave-balances'].exportPermission).toBe('hr.leave.export');
    expect(DATA_EXCHANGE_MODULE_META['hr-leave-balances'].importPermission).toBe('hr.leave.import');
    expect(DATA_EXCHANGE_MODULE_META['hr-leave-register'].exportPermission).toBe('hr.leave.export');

    setRuntimeCsrfCookieName('fs_csrf');
    const captured: Array<{ url: string; body: unknown }> = [];
    apiClient.defaults.adapter = (async (config) => {
      captured.push({
        url: String(config.url),
        body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
      });
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          data: {
            request: makeSampleRequest({ status: 'approved' }),
            balance: { id: 'bal-1', availableDays: '13.0' },
            totalDays: '1.0',
          },
          requestId: 'req-hr3-ui',
        },
      } as AxiosResponse;
    }) as AxiosAdapter;

    await previewLeaveRequest({
      leaveTypeId: 'lt-cl',
      startDate: '2026-06-03',
      endDate: '2026-06-03',
      startSession: 'full',
      endSession: 'full',
    });
    await adjustLeaveBalance({
      employeeId: 'emp-eng',
      leaveTypeId: 'lt-cl',
      leaveYear: 2026,
      daysDelta: '1.5',
      reason: 'Comp-off credit',
    });
    await decideLeaveRequest('lr-1', {
      decision: 'approved',
      expectedVersion: 1,
      handover: {
        coveringEmployeeId: 'u-cov',
        leaveReason: 'Covering leave LRQ-2026-00001',
        reassignLeads: true,
      },
    });

    expect(captured[0]!.url).toContain('/hr/leaves/requests/preview');
    expect(captured[1]!.url).toContain('/hr/leaves/balances/adjust');
    expect(captured[2]!.url).toContain('/hr/leaves/requests/lr-1/decide');
    expect((captured[2]!.body as { handover: { coveringEmployeeId: string } }).handover.coveringEmployeeId).toBe(
      'u-cov',
    );
  });

  it('renders MyLeavesPage balances and requests, and handles unlinked logins cleanly', () => {
    const { year } = getCurrentIstPeriod();
    const qcUnlinked = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcUnlinked.setQueryData(['auth', 'current-user'], {
      id: 'u-plain',
      companyId: 'co-1',
      name: 'Unlinked User',
      email: 'plain@example.test',
      mustChangePassword: false,
      permissions: ['hr.leave.self.read', 'hr.leave.self.apply'],
    });
    qcUnlinked.setQueryData(hrMyLeaveBalancesQuery(year).queryKey, {
      linkedEmployee: null,
      year,
      leaveTypes: SAMPLE_TYPES,
      balances: [],
    });
    qcUnlinked.setQueryData(
      hrLeaveRequestsQuery({ status: 'all', scope: 'me', year, limit: 50, offset: 0 }).queryKey,
      { total: 0, items: [] },
    );

    const unlinkedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcUnlinked },
          React.createElement(MyLeavesPage),
        ),
      ),
    );
    expect(unlinkedHtml).toContain('No HR Employee Profile Linked');

    const qcLinked = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcLinked.setQueryData(['auth', 'current-user'], {
      id: 'u-eng',
      companyId: 'co-1',
      name: 'Rohan Engineer',
      email: 'eng@example.test',
      mustChangePassword: false,
      permissions: ['hr.leave.self.read', 'hr.leave.self.apply'],
    });
    qcLinked.setQueryData(hrMyLeaveBalancesQuery(year).queryKey, {
      linkedEmployee: {
        id: 'emp-eng',
        employeeCode: 'ENG-01',
        fullName: 'Rohan Engineer',
        joiningDate: `${year}-01-01`,
        employmentStatus: 'active',
      },
      year,
      leaveTypes: SAMPLE_TYPES,
      balances: [
        {
          id: 'bal-cl',
          companyId: 'co-1',
          employeeId: 'emp-eng',
          leaveTypeId: 'lt-cl',
          leaveYear: year,
          openingDays: '0.0',
          accruedDays: '12.0',
          carryForwardDays: '0.0',
          adjustedDays: '0.0',
          usedDays: '2.0',
          pendingDays: '1.0',
          postedBalance: '10.0',
          availableDays: '9.0',
          rowVersion: 1,
          leaveTypeCode: 'CL',
          leaveTypeName: 'Casual Leave',
          isPaid: true,
          allowHalfDay: true,
          allowNegativeBalance: false,
        },
      ],
    });
    qcLinked.setQueryData(
      hrLeaveRequestsQuery({ status: 'all', scope: 'me', year, limit: 50, offset: 0 }).queryKey,
      { total: 1, items: [makeSampleRequest()] },
    );

    const linkedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcLinked },
          React.createElement(MyLeavesPage),
        ),
      ),
    );
    expect(linkedHtml).toContain('Casual Leave');
    expect(linkedHtml).toContain('9.0');
    expect(linkedHtml).toContain(`LRQ-${year}-00001`);
    expect(linkedHtml).toContain('Apply Leave');
    expect(linkedHtml).toContain('View');
  });

  it('enforces attachment-privacy UI separation on LeaveManagementPage (HR View vs Manager Locked badge) and renders LeavePoliciesPage', () => {
    const { year } = getCurrentIstPeriod();
    const sampleReq = makeSampleRequest();

    // 1. Direct reporting manager (hr.leave.approve, no hr.leave.manage) -> sees Locked "Attached" badge, NOT View button
    const qcMgr = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcMgr.setQueryData(['auth', 'current-user'], {
      id: 'u-mgr',
      companyId: 'co-1',
      name: 'Manager',
      email: 'mgr@example.test',
      mustChangePassword: false,
      permissions: ['hr.leave.team.read', 'hr.leave.approve'],
    });
    qcMgr.setQueryData(
      hrLeaveRequestsQuery({ status: 'pending', scope: 'team', year, limit: 50, offset: 0 }).queryKey,
      { total: 1, items: [sampleReq] },
    );

    const mgrHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcMgr },
          React.createElement(LeaveManagementPage),
        ),
      ),
    );
    expect(mgrHtml).toContain(`LRQ-${year}-00001`);
    expect(mgrHtml).toContain('Attached');
    expect(mgrHtml).toContain('Approve');
    expect(mgrHtml).not.toContain('Initialize Year');

    // 2. HR Manager (hr.leave.manage) -> sees Initialize Year, Carry Forward, and LeavePoliciesPage
    const qcHr = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcHr.setQueryData(['auth', 'current-user'], {
      id: 'u-hr',
      companyId: 'co-1',
      name: 'HR Manager',
      email: 'hr@example.test',
      mustChangePassword: false,
      permissions: ['hr.leave.read', 'hr.leave.manage', 'hr.leave.approve', 'hr.leave.export', 'hr.leave.import'],
    });
    qcHr.setQueryData(
      hrLeaveRequestsQuery({ status: 'pending', scope: 'all', year, limit: 50, offset: 0 }).queryKey,
      { total: 1, items: [sampleReq] },
    );
    qcHr.setQueryData(hrLeaveTypesQuery(true).queryKey, { items: SAMPLE_TYPES });

    const hrMgmtHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcHr },
          React.createElement(LeaveManagementPage),
        ),
      ),
    );
    expect(hrMgmtHtml).toContain('Initialize Year');
    expect(hrMgmtHtml).toContain('Carry Forward');
    expect(hrMgmtHtml).toContain('Export Register');

    const policyHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcHr },
          React.createElement(LeavePoliciesPage),
        ),
      ),
    );
    expect(policyHtml).toContain('Editable Delegated Default Quotas');
    expect(policyHtml).toContain('Casual Leave');
    expect(policyHtml).toContain('Sick Leave');
  });

  it('renders 0.5L and P+½L half-day leave cells cleanly inside AttendanceMusterPage', () => {
    const { year, month, yearMonth, todayIst } = getCurrentIstPeriod();
    const d1 = `${yearMonth}-01`;
    const d2 = `${yearMonth}-02`;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['auth', 'current-user'], {
      id: 'u-hr',
      companyId: 'co-1',
      name: 'HR Manager',
      email: 'hr@example.test',
      mustChangePassword: false,
      permissions: ['hr.attendance.read'],
    });
    queryClient.setQueryData(hrMastersLookupsQuery().queryKey, {
      departments: [],
      designations: [],
      shifts: [],
      branches: [],
    });

    const muster: MusterResponse = {
      period: { year, month, yearMonth, daysInMonth: 30, dates: [d1, d2] },
      todayIst,
      monthLock: {
        year,
        month,
        status: 'open',
        lockedByUserId: null,
        lockedByName: null,
        lockedAt: null,
        unlockedByUserId: null,
        unlockedAt: null,
        unlockReason: null,
        rowVersion: 1,
      },
      pendingRegularizationsCount: 0,
      employees: [
        {
          employee: {
            id: 'emp-eng',
            userId: 'u-eng',
            employeeCode: 'ENG-01',
            biometricUserId: null,
            fullName: 'Rohan Engineer',
            employmentType: 'permanent',
            employmentStatus: 'active',
            branchName: 'HQ',
            departmentName: 'Execution',
            designationName: 'Engineer',
            shiftCode: 'GEN-DAY',
            shiftName: 'General Day Shift',
          },
          days: {
            [d1]: {
              status: 'present',
              workedMinutes: 300,
              lateMinutes: 0,
              isLate: false,
              workedOnHoliday: false,
              workedOnWeekOff: false,
              leaveDayFraction: '0.5',
              paidLeaveFraction: '0.5',
              unpaidLeaveFraction: '0.0',
              isManualOverride: false,
              punchCount: 2,
            },
            [d2]: {
              status: null,
              workedMinutes: 0,
              lateMinutes: 0,
              isLate: false,
              workedOnHoliday: false,
              workedOnWeekOff: false,
              leaveDayFraction: '0.5',
              paidLeaveFraction: '0.5',
              unpaidLeaveFraction: '0.0',
              isManualOverride: false,
              punchCount: 0,
            },
          },
          summary: {
            presentDays: 1,
            halfDays: 0,
            absentDays: 0,
            inProgressDays: 0,
            missedPunchDays: 0,
            onLeaveDays: 0,
            onDutyDays: 0,
            holidayDays: 0,
            weekOffDays: 0,
            lateCount: 0,
            workedOnHolidayDays: 0,
            workedOnWeekOffDays: 0,
            totalWorkedMinutes: 300,
            totalOvertimeMinutes: 0,
            lateMarkPenaltyDays: 0,
          },
        },
      ],
    };

    queryClient.setQueryData(
      hrAttendanceMusterQuery({
        year,
        month,
        branchId: undefined,
        departmentId: undefined,
        search: undefined,
        scope: 'all',
      }).queryKey,
      muster,
    );

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(AttendanceMusterPage),
        ),
      ),
    );
    expect(html).toContain('P+½L');
    expect(html).toContain('0.5L');
  });
});
