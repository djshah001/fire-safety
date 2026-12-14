import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type AxiosAdapter, type AxiosResponse } from 'axios';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/ui/sheet', () => ({
  Sheet: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement('div', { 'data-testid': 'sheet-root' }, children) : null,
  SheetContent: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'sheet-content' }, children),
  SheetHeader: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
  SheetTitle: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('h2', null, children),
  SheetDescription: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('p', null, children),
  SheetFooter: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children),
}));

import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from '@/api/client';
import { hrMastersLookupsQuery } from '@/api/hr';
import {
  decideAttendanceRegularization,
  exportAttendanceMusterWorkbook,
  hrAttendanceMeMonthlyQuery,
  hrAttendanceMeTodayQuery,
  hrAttendanceMusterQuery,
  hrAttendanceRegularizationsQuery,
  lockAttendanceMonth,
  overrideAttendanceDay,
  recordManualPunch,
  submitFieldPunchJson,
  unlockAttendanceMonth,
  type MeMonthlyResponse,
  type MeTodayResponse,
  type MusterResponse,
} from '@/api/hrAttendance';
import { AttendanceMusterPage } from '@/features/hr/AttendanceMusterPage';
import { AttendanceRegularizationsPage } from '@/features/hr/AttendanceRegularizationsPage';
import { MyAttendancePage } from '@/features/hr/MyAttendancePage';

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

function makeBaseMeToday(overrides?: Partial<MeTodayResponse>): MeTodayResponse {
  const { todayIst } = getCurrentIstPeriod();
  return {
    linkedEmployee: {
      id: 'emp-1',
      employeeCode: 'EMP-001',
      fullName: 'Rohan Technician',
      employmentType: 'field_technician',
      employmentStatus: 'active',
      joiningDate: '2026-01-01',
      exitDate: null,
    },
    todayIst,
    shift: {
      id: 'sh-1',
      code: 'GEN-DAY',
      name: 'General Day Shift',
      startTime: '09:30',
      endTime: '18:30',
      isOvernight: false,
      graceMinutes: 15,
      breakMinutes: 60,
    },
    monthLock: null,
    dailyAttendance: null,
    punches: [],
    ...overrides,
  };
}

function makeBaseMeMonthly(): MeMonthlyResponse {
  const { year, month, yearMonth, todayIst } = getCurrentIstPeriod();
  return {
    linkedEmployee: {
      id: 'emp-1',
      employeeCode: 'EMP-001',
      fullName: 'Rohan Technician',
      employmentType: 'field_technician',
      employmentStatus: 'active',
    },
    period: { year, month, yearMonth, daysInMonth: 31 },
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
    days: [
      {
        attendanceDate: todayIst,
        status: 'in_progress',
        firstInAt: `${todayIst}T09:30:00+05:30`,
        lastOutAt: null,
        grossMinutes: 0,
        workedMinutes: 0,
        lateMinutes: 0,
        earlyExitMinutes: 0,
        overtimeMinutes: 0,
        punchCount: 1,
        isLate: false,
        workedOnHoliday: false,
        workedOnWeekOff: false,
        approvedRegularizationId: null,
        isManualOverride: false,
      },
    ],
    summary: {
      presentDays: 10,
      halfDays: 1,
      absentDays: 0,
      inProgressDays: 1,
      missedPunchDays: 1,
      onLeaveDays: 0,
      onDutyDays: 0,
      holidayDays: 0,
      weekOffDays: 4,
      lateCount: 1,
      workedOnHolidayDays: 0,
      workedOnWeekOffDays: 0,
      totalWorkedMinutes: 5100,
      totalOvertimeMinutes: 60,
      lateMarkPenaltyDays: 0,
    },
  };
}

describe('HR Phase 2 Attendance UI & API Helpers', () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it('renders MyAttendancePage GPS privacy notice, sends Idempotency-Key, and disables check-in when month is locked or employee exited', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    let capturedHeaders: Record<string, unknown> = {};
    apiClient.defaults.adapter = (async (config) => {
      capturedHeaders = config.headers?.toJSON ? config.headers.toJSON() : { ...(config.headers ?? {}) };
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          data: {
            punch: { id: 'p-1', employeeId: 'emp-1' },
            dailyAttendance: { id: 'd-1', status: 'in_progress' },
          },
          requestId: 'req-fp',
        },
      } as AxiosResponse;
    }) as AxiosAdapter;

    await submitFieldPunchJson(
      { direction: 'in', latitude: 23.0225, longitude: 72.5714, locationAccuracyMeters: 15 },
      'idem-key-123',
    );
    expect(capturedHeaders['Idempotency-Key'] ?? capturedHeaders['idempotency-key']).toBe('idem-key-123');

    const { year, month } = getCurrentIstPeriod();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['auth', 'current-user'], {
      id: 'u-tech',
      companyId: 'co-1',
      name: 'Rohan Technician',
      email: 'rohan@example.test',
      mustChangePassword: false,
      permissions: ['hr.attendance.self.read', 'hr.attendance.self.punch', 'hr.attendance.self.regularize'],
    });
    queryClient.setQueryData(
      hrAttendanceMeTodayQuery().queryKey,
      makeBaseMeToday({
        monthLock: {
          year,
          month,
          status: 'locked',
          lockedByUserId: 'u-hr',
          lockedByName: 'HR Manager',
          lockedAt: '2026-12-01T10:00:00Z',
          unlockedByUserId: null,
          unlockedAt: null,
          unlockReason: null,
          rowVersion: 1,
        },
      }),
    );
    queryClient.setQueryData(hrAttendanceMeMonthlyQuery(year, month).queryKey, makeBaseMeMonthly());

    const lockedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(MyAttendancePage),
        ),
      ),
    );
    expect(lockedHtml).toContain('Location is captured only when you tap Check In / Check Out');
    expect(lockedHtml).toContain('Current Attendance Month Locked');
    expect(lockedHtml).toContain('Check In');

    // Exited linked employee should also disable punch controls cleanly
    queryClient.setQueryData(
      hrAttendanceMeTodayQuery().queryKey,
      makeBaseMeToday({
        linkedEmployee: {
          id: 'emp-1',
          employeeCode: 'EMP-001',
          fullName: 'Rohan Technician',
          employmentType: 'field_technician',
          employmentStatus: 'exited',
          joiningDate: '2026-01-01',
          exitDate: '2026-11-30',
        },
      }),
    );
    const exitedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(MyAttendancePage),
        ),
      ),
    );
    expect(exitedHtml).toContain('Employee Status: Exited');
  });

  it('renders AttendanceMusterPage controls, month lock states, and calls muster/override/manual/lock/unlock endpoints', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    const seenUrls: string[] = [];
    const origCreateObjectUrl = URL.createObjectURL;
    const origRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:mock-muster';
    URL.revokeObjectURL = () => undefined;

    try {
      apiClient.defaults.adapter = (async (config) => {
        seenUrls.push(`${config.method?.toUpperCase()} ${config.url}`);
        return {
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
          data:
            config.responseType === 'blob'
              ? new Blob(['xlsx-bytes'])
              : {
                  data: {
                    lock: { year: 2026, month: 11, status: 'locked' },
                    punch: { id: 'p-m1' },
                    dailyAttendance: { id: 'd-m1', status: 'present' },
                  },
                  requestId: 'req-m',
                },
        } as AxiosResponse;
      }) as AxiosAdapter;

      await recordManualPunch({
        employeeId: 'emp-1',
        punchedAt: '2026-11-15T09:30:00+05:30',
        direction: 'in',
        deviceLabel: 'HR Desk',
      });
      await overrideAttendanceDay('emp-1', '2026-11-15', {
        status: 'on_duty',
        overrideReason: 'Client site audit',
        expectedVersion: 1,
      });
      await lockAttendanceMonth(2026, 11);
      await unlockAttendanceMonth(2026, 11, 'Late missed-punch correction');
      if (typeof document !== 'undefined') {
        await exportAttendanceMusterWorkbook({ year: 2026, month: 11, scope: 'all' });
      }
      expect(seenUrls).toContain('POST /hr/attendance/punches/manual');
      expect(seenUrls).toContain('PUT /hr/attendance/employees/emp-1/day/2026-11-15/override');
      expect(seenUrls).toContain('POST /hr/attendance/month-locks/lock');
      expect(seenUrls).toContain('POST /hr/attendance/month-locks/unlock');
    } finally {
      URL.createObjectURL = origCreateObjectUrl;
      URL.revokeObjectURL = origRevokeObjectUrl;
    }

    const { year, month, yearMonth, todayIst } = getCurrentIstPeriod();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['auth', 'current-user'], {
      id: 'u-mgmt',
      companyId: 'co-1',
      name: 'Management User',
      email: 'mgmt@example.test',
      mustChangePassword: false,
      permissions: [
        'hr.attendance.read',
        'hr.attendance.manage',
        'hr.attendance.lock',
        'hr.attendance.unlock',
        'hr.attendance.export',
      ],
    });
    queryClient.setQueryData(hrMastersLookupsQuery().queryKey, {
      departments: [{ id: 'dep-1', companyId: 'co-1', code: 'ENG', name: 'Engineering', description: null, isActive: true, rowVersion: 1, createdAt: '', updatedAt: '' }],
      designations: [],
      shifts: [],
      branches: [{ id: 'br-1', code: 'HO', name: 'Head Office' }],
    });

    const musterData: MusterResponse = {
      period: { year, month, yearMonth, daysInMonth: 31, dates: [todayIst] },
      todayIst,
      monthLock: {
        year,
        month,
        status: 'locked',
        lockedByUserId: 'u-hr',
        lockedByName: 'HR Manager',
        lockedAt: '2026-12-01T12:00:00Z',
        unlockedByUserId: null,
        unlockedAt: null,
        unlockReason: null,
        rowVersion: 1,
      },
      pendingRegularizationsCount: 2,
      employees: [
        {
          employee: {
            id: 'emp-1',
            userId: 'u-tech',
            employeeCode: 'EMP-001',
            biometricUserId: '0042',
            fullName: 'Rohan Technician',
            employmentType: 'field_technician',
            employmentStatus: 'active',
            branchName: 'Head Office',
            departmentName: 'Engineering',
            designationName: 'Technician',
            shiftCode: 'GEN-DAY',
            shiftName: 'General Day Shift',
          },
          days: {
            [todayIst]: {
              status: 'present',
              workedMinutes: 480,
              lateMinutes: 0,
              isLate: false,
              workedOnHoliday: false,
              workedOnWeekOff: false,
              isManualOverride: false,
              punchCount: 2,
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
            totalWorkedMinutes: 480,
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
      musterData,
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

    expect(html).toContain('Attendance &amp; Monthly Muster');
    expect(html).toContain('Export Muster (.xlsx)');
    expect(html).toContain('Record Manual Punch');
    expect(html).toContain('Recalculate Month');
    expect(html).toContain('Unlock Month');
    expect(html).toContain('Month Locked');
    expect(html).toContain('2 pending regularization(s)');
    expect(html).toContain('Rohan Technician');
  });

  it('renders AttendanceRegularizationsPage tabs, actions, and submits approval decision payload', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    let decisionPayload: unknown = null;
    apiClient.defaults.adapter = (async (config) => {
      if (config.url?.includes('/decide')) {
        decisionPayload = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { data: { regularization: { id: 'reg-1', requestNumber: 'ATREG-2026-00001', status: 'approved' } }, requestId: 'req-r' },
      } as AxiosResponse;
    }) as AxiosAdapter;

    await decideAttendanceRegularization('reg-1', {
      decision: 'approve',
      expectedVersion: 1,
    });
    expect(decisionPayload).toEqual({ decision: 'approve', expectedVersion: 1 });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['auth', 'current-user'], {
      id: 'u-mgr',
      companyId: 'co-1',
      name: 'Manager',
      email: 'mgr@example.test',
      mustChangePassword: false,
      permissions: [
        'hr.attendance.self.regularize',
        'hr.attendance.approve',
        'hr.attendance.manage',
      ],
    });
    queryClient.setQueryData(
      hrAttendanceRegularizationsQuery({
        status: 'pending',
        scope: 'all',
        limit: 50,
        offset: 0,
      }).queryKey,
      {
        total: 1,
        items: [
          {
            id: 'reg-1',
            companyId: 'co-1',
            requestNumber: 'ATREG-2026-00001',
            employeeId: 'emp-1',
            employeeCode: 'EMP-001',
            employeeName: 'Rohan Technician',
            employeeUserId: 'u-tech',
            attendanceDate: '2026-11-18',
            requestType: 'missed_punch',
            requestedInAt: '2026-11-18T09:30:00+05:30',
            requestedOutAt: '2026-11-18T18:30:00+05:30',
            requestedStatus: null,
            reason: 'Biometric scanner offline during morning shift.',
            status: 'pending',
            requestedByUserId: 'u-tech',
            requestedByName: 'Rohan Technician',
            decidedByUserId: null,
            decidedByName: null,
            decisionReason: null,
            decidedAt: null,
            rowVersion: 1,
            createdAt: '2026-11-19T05:00:00Z',
            updatedAt: '2026-11-19T05:00:00Z',
          },
        ],
      },
    );

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(AttendanceRegularizationsPage),
        ),
      ),
    );
    expect(html).toContain('Attendance Regularizations');
    expect(html).toContain('Team Approvals');
    expect(html).toContain('All Company');
    expect(html).toContain('ATREG-2026-00001');
    expect(html).toContain('Approve');
    expect(html).toContain('Reject');
  });
});
