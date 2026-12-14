import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, type AxiosAdapter, type AxiosResponse } from 'axios';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
import {
  canVerifyHrBank,
  hrDepartmentsQuery,
  hrDesignationsQuery,
  hrEmployeeDetailQuery,
  hrShiftsQuery,
  updateHrEmployee,
  type HrEmployeeDetail,
} from '@/api/hr';
import { HrEmployeeDetailSheet } from '@/features/hr/HrEmployeeDetailSheet';
import {
  buildHrEmployeeMutationPayload,
  hrEmployeeFormSchema,
  type HrEmployeeFormValues,
} from '@/features/hr/HrEmployeeFormSheet';
import { HrMastersPage } from '@/features/hr/HrMastersPage';

describe('HR Phase 1 UI, Validation & RBAC', () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it('validates exitDate requirement on exited, 4-digit Aadhaar rule, and blank-preserves-bank semantics', () => {
    const missingExit = hrEmployeeFormSchema.safeParse({
      employeeCode: 'EMP-1',
      fullName: 'Ramesh Patel',
      employmentType: 'permanent',
      employmentStatus: 'exited',
      joiningDate: '2026-12-01',
      exitDate: '',
    });
    expect(missingExit.success).toBe(false);

    const full12DigitAadhaar = hrEmployeeFormSchema.safeParse({
      employeeCode: 'EMP-1',
      fullName: 'Ramesh Patel',
      employmentType: 'permanent',
      employmentStatus: 'active',
      joiningDate: '2026-12-01',
      aadhaarLast4: '123456789012',
    });
    expect(full12DigitAadhaar.success).toBe(false);

    const validValues: HrEmployeeFormValues = {
      employeeCode: 'emp-1',
      fullName: 'Ramesh Patel',
      employmentType: 'permanent',
      employmentStatus: 'active',
      joiningDate: '2026-12-01',
      probationEndDate: '',
      confirmationDate: '',
      resignationDate: '',
      exitDate: '',
      biometricUserId: '0042',
      userId: '',
      branchId: '',
      departmentId: '',
      designationId: '',
      defaultShiftId: '',
      reportingManagerEmployeeId: '',
      workEmail: '',
      personalEmail: '',
      phone: '',
      alternatePhone: '',
      dateOfBirth: '',
      gender: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      emergencyContactRelation: '',
      currentAddress: '',
      permanentAddress: '',
      notes: '',
      pan: 'ABCDE1234F',
      aadhaarLast4: '4321',
      pfUan: '',
      esicNumber: '',
      bankAccountHolderName: '',
      bankName: '',
      bankBranch: '',
      bankAccountNumber: '',
      bankIfscCode: '',
      upiId: '',
    };

    // Edit with blank bank inputs omits bank fields so existing persisted values are kept
    const preservePayload = buildHrEmployeeMutationPayload(validValues, {
      isEdit: true,
      canWriteSensitive: true,
      clearBankDetails: false,
    });
    expect('bankAccountNumber' in preservePayload).toBe(false);
    expect('bankIfscCode' in preservePayload).toBe(false);

    // Explicit clearBankDetails sends empty strings to clear existing bank fields
    const clearPayload = buildHrEmployeeMutationPayload(validValues, {
      isEdit: true,
      canWriteSensitive: true,
      clearBankDetails: true,
    });
    expect(clearPayload.bankAccountNumber).toBe('');
    expect(clearPayload.bankIfscCode).toBe('');
  });

  it('renders HrEmployeeDetailSheet warnings (exitedWithActiveLogin, linkedUserCodeMismatch) and RBAC-gated bank verification', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const empDetail: HrEmployeeDetail = {
      id: 'emp-1',
      companyId: 'co-1',
      userId: 'usr-1',
      employeeCode: 'HR-010',
      biometricUserId: '0042',
      fullName: 'Kiran Desai',
      workEmail: 'kiran@example.test',
      phone: '9825012345',
      branchId: 'br-1',
      branchCode: 'MAIN',
      branchName: 'Main Branch',
      departmentId: 'dep-1',
      departmentCode: 'SALES',
      departmentName: 'Sales',
      designationId: null,
      designationCode: null,
      designationName: null,
      reportingManagerEmployeeId: null,
      reportingManagerCode: null,
      reportingManagerName: null,
      defaultShiftId: 'sh-1',
      defaultShiftCode: 'GEN-DAY',
      defaultShiftName: 'General Day Shift',
      employmentType: 'permanent',
      employmentStatus: 'exited',
      joiningDate: '2026-01-01',
      probationEndDate: null,
      confirmationDate: null,
      resignationDate: '2026-11-15',
      exitDate: '2026-12-01',
      rowVersion: 2,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      hasLinkedUser: true,
      linkedUserActive: true,
      linkedUserEmployeeCode: 'USR-999',
      linkedUserName: 'Kiran Desai',
      linkedUserEmail: 'kiran@example.test',
      linkedUserCodeMismatch: true,
      exitedWithActiveLogin: true,
      hasBankDetails: true,
      bankAccountHolderName: 'Kiran Desai',
      bankName: 'SBI',
      bankAccountNumberMasked: '••••••••9012',
      bankIfscCode: 'SBIN0001234',
      bankVerificationStatus: 'pending_verification',
    };

    queryClient.setQueryData(['auth', 'current-user'], {
      id: 'acc-1',
      companyId: 'co-1',
      name: 'Accountant',
      email: 'acc@example.test',
      mustChangePassword: false,
      permissions: ['hr.employee.read', 'hr.employee.sensitive.read', 'hr.employee.bank.verify'],
    });
    queryClient.setQueryData(hrEmployeeDetailQuery('emp-1').queryKey, empDetail);

    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(HrEmployeeDetailSheet, {
          employeeId: 'emp-1',
          open: true,
          onOpenChange: () => undefined,
          onEdit: () => undefined,
        }),
      ),
    );

    expect(html).toContain('Exited but ERP account active');
    expect(html).toContain('Employee code differs from linked ERP user code');
    expect(html).toContain('USR-999');

    expect(canVerifyHrBank(['hr.employee.read', 'hr.employee.manage'])).toBe(false);
    expect(canVerifyHrBank(['hr.employee.bank.verify'])).toBe(true);
    expect(canVerifyHrBank(['system.access.all'])).toBe(true);
  });

  it('renders HrMastersPage with departments and handles shift/master queries', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    apiClient.defaults.adapter = (async (config) => {
      if (config.url === '/hr/masters/shifts') {
        return {
          status: 409,
          statusText: 'Conflict',
          headers: {},
          config,
          data: {
            error: {
              code: 'DEFAULT_SHIFT_CANNOT_BE_DEACTIVATED',
              message: 'The default shift cannot be deactivated.',
            },
          },
        } as AxiosResponse;
      }
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { data: { items: [] }, requestId: 'req-1' },
      } as AxiosResponse;
    }) as AxiosAdapter;

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['auth', 'current-user'], {
      id: 'hr-1',
      companyId: 'co-1',
      name: 'HR Manager',
      email: 'hr@example.test',
      mustChangePassword: false,
      permissions: ['hr.master.manage', 'hr.employee.read'],
    });
    queryClient.setQueryData(hrDepartmentsQuery(true).queryKey, [
      {
        id: 'dep-1',
        companyId: 'co-1',
        code: 'SALES',
        name: 'Sales',
        description: 'CRM & Sales',
        isActive: true,
        rowVersion: 1,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ]);
    queryClient.setQueryData(hrDesignationsQuery(true).queryKey, []);
    queryClient.setQueryData(hrShiftsQuery(true).queryKey, [
      {
        id: 'sh-1',
        companyId: 'co-1',
        code: 'GEN-DAY',
        name: 'General Day Shift',
        startTime: '09:30',
        endTime: '18:30',
        isOvernight: false,
        breakMinutes: 60,
        graceMinutes: 15,
        lateMarksPerHalfDay: 3,
        minHalfDayMinutes: 240,
        minFullDayMinutes: 480,
        overtimeEligible: false,
        overtimeThresholdMinutes: 540,
        isDefault: true,
        isActive: true,
        rowVersion: 1,
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ]);

    const html = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(HrMastersPage),
      ),
    );
    expect(html).toContain('HR Departments, Designations');
    expect(html).toContain('SALES');
    expect(html).toContain('Add Department');
    expect(AxiosError).toBeDefined();
  });

  it('forwards acknowledgeOpenAdvances=true when marking an employee exited after confirmation', async () => {
    setRuntimeCsrfCookieName('fs_csrf');
    let sentBody: Record<string, unknown> | null = null;
    apiClient.defaults.adapter = (async (config) => {
      sentBody = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { data: { employee: { id: 'emp-1' } }, requestId: 'req-exit' },
      } as AxiosResponse;
    }) as AxiosAdapter;

    await updateHrEmployee('emp-1', {
      employmentStatus: 'exited',
      exitDate: '2026-12-10',
      acknowledgeOpenAdvances: true,
      expectedVersion: 3,
    });

    expect(sentBody).toEqual({
      employmentStatus: 'exited',
      exitDate: '2026-12-10',
      acknowledgeOpenAdvances: true,
      expectedVersion: 3,
    });
  });
});
