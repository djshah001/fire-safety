import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type AxiosAdapter, type AxiosResponse } from 'axios';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { apiClient, resetRuntimeCsrfForTests, setRuntimeCsrfCookieName } from '@/api/client';
import { DATA_EXCHANGE_MODULE_META } from '@/api/dataExchange';
import { hrEmployeesQuery } from '@/api/hr';
import {
  DEFAULT_TALLY_LEDGER_MAPPING,
  addPayrollAdjustment,
  createAdvance,
  createSalaryStructure,
  decidePayrollRun,
  generatePayrollRun,
  hrAdvancesQuery,
  hrMyAdvancesQuery,
  hrMyPayslipsQuery,
  hrPayrollRunDetailQuery,
  hrPayrollRunsQuery,
  hrSalaryStructuresQuery,
  hrStatutoryConfigQuery,
  type HrEmployeeAdvanceDto,
  type HrMyPayslipDto,
  type HrPayrollLineDto,
  type HrPayrollRunDetailDto,
  type HrSalaryStructureDto,
} from '@/api/hrPayroll';
import { EmployeeAdvancesPage } from '@/features/hr/EmployeeAdvancesPage';
import { MyPayslipsPage } from '@/features/hr/MyPayslipsPage';
import { PayrollRunDetailPage } from '@/features/hr/PayrollRunDetailPage';
import { PayrollRunsPage } from '@/features/hr/PayrollRunsPage';
import { SalaryStructuresPage } from '@/features/hr/SalaryStructuresPage';
import { StatutorySettingsPage } from '@/features/hr/StatutorySettingsPage';

function makeSalaryStructure(overrides?: Partial<HrSalaryStructureDto>): HrSalaryStructureDto {
  return {
    id: 'ss-1',
    companyId: 'co-1',
    employeeId: 'emp-1',
    employeeCode: 'ENG-01',
    employeeName: 'Rohan Engineer',
    departmentName: 'Execution',
    employmentStatus: 'active',
    effectiveFrom: '2026-04-01',
    basicSalary: '11000.00',
    dearnessAllowance: '0.00',
    hra: '6000.00',
    conveyanceAllowance: '2000.00',
    specialAllowance: '6000.00',
    otherFixedAllowance: '0.00',
    monthlyGross: '25000.00',
    basicBelowFiftyPercent: true,
    pfApplicable: true,
    pfCappedAtCeiling: true,
    epsEligible: true,
    esicApplicable: false,
    isDisabledEmployee: false,
    ptApplicable: true,
    defaultPayoutMode: 'bank_transfer',
    notes: null,
    isActive: true,
    rowVersion: 1,
    createdAt: '2026-04-01T00:00:00Z',
    updatedAt: '2026-04-01T00:00:00Z',
    ...overrides,
  };
}

function makeAdvance(overrides?: Partial<HrEmployeeAdvanceDto>): HrEmployeeAdvanceDto {
  return {
    id: 'adv-1',
    companyId: 'co-1',
    advanceNumber: 'ADV-2026-00001',
    employeeId: 'emp-1',
    employeeCode: 'ENG-01',
    employeeName: 'Rohan Engineer',
    employeeUserId: 'u-eng',
    departmentName: 'Execution',
    principalAmount: '20000.00',
    monthlyEmiAmount: '5000.00',
    remainingBalance: '15000.00',
    status: 'active',
    disbursedAt: '2026-04-05',
    recoveryStartMonth: '2026-05',
    reason: 'Medical family advance',
    requestedByUserId: 'u-hr',
    requestedByName: 'HR Manager',
    approvedByUserId: 'u-mgmt',
    approvedAt: '2026-04-05T10:00:00Z',
    decisionReason: 'Approved by management',
    rowVersion: 2,
    createdAt: '2026-04-04T09:00:00Z',
    updatedAt: '2026-04-05T10:00:00Z',
    ...overrides,
  };
}

function makePayrollLine(overrides?: Partial<HrPayrollLineDto>): HrPayrollLineDto {
  return {
    id: 'line-1',
    payrollRunId: 'run-1',
    employeeId: 'emp-1',
    employeeCode: 'ENG-01',
    employeeName: 'Rohan Engineer',
    departmentName: 'Execution',
    designationName: 'Site Engineer',
    salaryStructureId: 'ss-1',
    daysInMonth: 30,
    employedDays: 30,
    nonEmployedDays: 0,
    payableDays: '30.0',
    lopDays: '0.0',
    paidLeaveDays: '1.0',
    unpaidLeaveDays: '0.0',
    latePenaltyDays: '0.0',
    unresolvedMissedPunchDays: 0,
    overtimeMinutes: 0,
    workedOnHolidayDays: 0,
    workedOnWeekOffDays: 0,
    earnedBasic: '11000.00',
    earnedDa: '0.00',
    earnedHra: '6000.00',
    earnedConveyance: '2000.00',
    earnedSpecial: '6000.00',
    earnedOtherFixed: '0.00',
    overtimePay: '0.00',
    holidayWorkPay: '0.00',
    weekOffWorkPay: '0.00',
    positiveAdjustmentsTotal: '1500.00',
    grossEarnings: '26500.00',
    pfWages: '17000.00',
    epsWages: '17000.00',
    edliWages: '17000.00',
    empEpf: '2040.00',
    esicWages: '0.00',
    empEsic: '0.00',
    ptAmount: '200.00',
    tdsAmount: '0.00',
    negativeAdjustmentsTotal: '0.00',
    netBeforeAdvance: '24260.00',
    isNegativeNetBeforeAdvance: false,
    advanceRecoveryAmount: '5000.00',
    totalDeductions: '7240.00',
    netPay: '19260.00',
    emprEpf: '624.00',
    emprEps: '1416.00',
    emprEdli: '85.00',
    epfAdminCharges: '85.00',
    emprEsic: '0.00',
    totalEmployerContributions: '2210.00',
    plannedAdvanceRecoveries: [
      {
        advanceId: 'adv-1',
        advanceNumber: 'ADV-2026-00001',
        scheduledAmount: '5000.00',
        actualAmount: '5000.00',
        skippedReason: null,
      },
    ],
    payoutMode: 'bank_transfer',
    holdReason: null,
    bankVerificationStatusSnapshot: 'verified',
    bankMaskedSnapshot: '••••4321',
    hasPayslipPdf: false,
    payslipGeneratedAt: null,
    rowVersion: 1,
    adjustments: [
      {
        id: 'adj-1',
        adjustmentType: 'arrears',
        direction: 'earning',
        isEsicTaxable: true,
        amount: '1500.00',
        description: 'Backdated site arrears',
        createdAt: '2026-04-30T10:00:00Z',
      },
    ],
    ...overrides,
  };
}

function makeRunDetail(overrides?: Partial<HrPayrollRunDetailDto['run']>): HrPayrollRunDetailDto {
  return {
    run: {
      id: 'run-1',
      companyId: 'co-1',
      runNumber: 'PAY-2026-00001',
      year: 2026,
      month: 4,
      yearMonth: '2026-04',
      runType: 'regular',
      status: 'submitted',
      employeeCount: 1,
      totalGrossEarnings: '26500.00',
      totalEmployeeDeductions: '7240.00',
      totalAdvanceRecoveries: '5000.00',
      totalNetPay: '19260.00',
      totalEmployerContributions: '2210.00',
      preparedByUserId: 'u-hr',
      preparedByName: 'HR Manager',
      submittedByUserId: 'u-hr',
      submittedAt: '2026-05-01T09:00:00Z',
      approvedByUserId: null,
      approvedAt: null,
      approvalNotes: null,
      paidByUserId: null,
      paidAt: null,
      paymentDate: null,
      paymentReference: null,
      cancelledByUserId: null,
      cancelledAt: null,
      cancelReason: null,
      rowVersion: 2,
      createdAt: '2026-05-01T08:00:00Z',
      updatedAt: '2026-05-01T09:00:00Z',
      statutoryConfigSnapshot: { epfEnabled: true, ptEnabled: true },
      ...overrides,
    },
    lines: [makePayrollLine()],
    warnings: {
      missingSalaryEmployees: [],
      missedPunchEmployees: [],
      unverifiedBankEmployees: [
        {
          employeeId: 'emp-2',
          employeeCode: 'TECH-02',
          employeeName: 'Field Technician',
          bankVerificationStatus: 'pending_verification',
        },
      ],
      negativeNetEmployees: [],
      excludedNoStructureEmployees: [],
      statutorySwitchWarnings: [],
    },
  };
}

describe('HR Payroll UI pages, Data Exchange meta & API contracts (HR-4)', () => {
  const originalAdapter = apiClient.defaults.adapter;

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    resetRuntimeCsrfForTests();
  });

  it('registers hr-salary-structures & hr-payroll-register Data Exchange meta and dispatches payroll API payloads', async () => {
    expect(DATA_EXCHANGE_MODULE_META['hr-salary-structures'].exportPermission).toBe('hr.payroll.export');
    expect(DATA_EXCHANGE_MODULE_META['hr-salary-structures'].importPermission).toBe('hr.payroll.import');
    expect(DATA_EXCHANGE_MODULE_META['hr-payroll-register'].exportPermission).toBe('hr.payroll.export');
    expect(DATA_EXCHANGE_MODULE_META['hr-payroll-register'].importPermission).toBe('hr.payroll.export');

    setRuntimeCsrfCookieName('fs_csrf');
    const captured: Array<{ url: string; method: string; body: unknown }> = [];
    apiClient.defaults.adapter = (async (config) => {
      captured.push({
        url: String(config.url),
        method: String(config.method ?? 'get').toUpperCase(),
        body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
      });
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          data: {
            salaryStructure: makeSalaryStructure(),
            advance: makeAdvance(),
            ...makeRunDetail(),
          },
          requestId: 'req-hr4-ui',
        },
      } as AxiosResponse;
    }) as AxiosAdapter;

    await createSalaryStructure({
      employeeId: 'emp-1',
      effectiveFrom: '2026-04-01',
      basicSalary: '15000.00',
      dearnessAllowance: '0.00',
      hra: '6000.00',
      conveyanceAllowance: '0.00',
      specialAllowance: '4000.00',
      otherFixedAllowance: '0.00',
      pfApplicable: true,
      pfCappedAtCeiling: true,
      epsEligible: true,
      esicApplicable: false,
      isDisabledEmployee: false,
      ptApplicable: true,
      defaultPayoutMode: 'bank_transfer',
    });
    await createAdvance({
      employeeId: 'emp-1',
      principalAmount: '20000.00',
      monthlyEmiAmount: '5000.00',
      recoveryStartMonth: '2026-05',
      reason: 'Family medical emergency',
    });
    await generatePayrollRun({ year: 2026, month: 4, runType: 'regular' });
    await addPayrollAdjustment('run-1', 'line-1', {
      adjustmentType: 'arrears',
      direction: 'earning',
      isEsicTaxable: true,
      amount: '1500.00',
      description: 'Backdated arrears',
    });
    await decidePayrollRun('run-1', {
      decision: 'approved',
      reason: 'Verified attendance & totals',
      expectedVersion: 2,
    });

    expect(captured.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST /hr/payroll/salary-structures',
      'POST /hr/advances',
      'POST /hr/payroll/runs/generate',
      'POST /hr/payroll/runs/run-1/lines/line-1/adjustments',
      'POST /hr/payroll/runs/run-1/decide',
    ]);
  });

  it('renders SalaryStructuresPage with 50% Code on Wages warning and paid-period guardrail', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['auth', 'current-user'], {
      id: 'u-hr',
      companyId: 'co-1',
      name: 'HR Manager',
      email: 'hr@example.test',
      mustChangePassword: false,
      permissions: ['hr.payroll.read', 'hr.payroll.prepare', 'hr.payroll.export', 'hr.payroll.import'],
    });
    qc.setQueryData(hrSalaryStructuresQuery({ search: '', activeOnly: true }).queryKey, {
      items: [makeSalaryStructure()],
      lastApprovedOrPaidMonthEnd: '2026-03-31',
    });
    qc.setQueryData(hrEmployeesQuery({ page: 1, pageSize: 100 }).queryKey, {
      items: [],
      total: 0,
      page: 1,
      pageSize: 100,
    });

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qc },
          React.createElement(SalaryStructuresPage),
        ),
      ),
    );

    expect(html).toContain('Salary Structures');
    expect(html).toContain('Paid Period Guardrail');
    expect(html).toContain('2026-03-31');
    expect(html).toContain('Basic &lt; 50%');
    expect(html).toContain('Rohan Engineer');
  });

  it('renders EmployeeAdvancesPage with balances, pending approval actions & ledger button', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['auth', 'current-user'], {
      id: 'u-mgmt',
      companyId: 'co-1',
      name: 'Director',
      email: 'mgmt@example.test',
      mustChangePassword: false,
      permissions: ['hr.payroll.read', 'hr.advance.manage', 'hr.advance.approve'],
    });
    qc.setQueryData(hrAdvancesQuery({ status: '', search: '' }).queryKey, [
      makeAdvance(),
      makeAdvance({
        id: 'adv-2',
        advanceNumber: 'ADV-2026-00002',
        status: 'pending',
        remainingBalance: '10000.00',
        principalAmount: '10000.00',
      }),
    ]);
    qc.setQueryData(hrEmployeesQuery({ page: 1, pageSize: 100 }).queryKey, {
      items: [],
      total: 0,
      page: 1,
      pageSize: 100,
    });

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qc },
          React.createElement(EmployeeAdvancesPage),
        ),
      ),
    );

    expect(html).toContain('Employee Salary Advances');
    expect(html).toContain('ADV-2026-00001');
    expect(html).toContain('ADV-2026-00002');
    expect(html).toContain('Approve');
    expect(html).toContain('Ledger');
    expect(html).toContain('Tally Recording Note');
  });

  it('renders PayrollRunDetailPage with warnings, masked bank snapshots, approval & payout controls', () => {
    const qcSubmitted = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcSubmitted.setQueryData(['auth', 'current-user'], {
      id: 'u-mgmt',
      companyId: 'co-1',
      name: 'Director',
      email: 'mgmt@example.test',
      mustChangePassword: false,
      permissions: ['hr.payroll.read', 'hr.payroll.approve', 'hr.payroll.mark_paid', 'hr.payroll.payout.export', 'hr.payroll.tally.export'],
    });
    qcSubmitted.setQueryData(hrPayrollRunDetailQuery('run-1').queryKey, makeRunDetail());

    const submittedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/hr/payroll/run-1'] },
        React.createElement(
          QueryClientProvider,
          { client: qcSubmitted },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/hr/payroll/:id',
              element: React.createElement(PayrollRunDetailPage),
            }),
          ),
        ),
      ),
    );

    expect(submittedHtml).toContain('PAY-2026-00001');
    expect(submittedHtml).toContain('Approve Run');
    expect(submittedHtml).toContain('Unverified bank accounts');
    expect(submittedHtml).toContain('••••4321');

    const qcApproved = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcApproved.setQueryData(['auth', 'current-user'], {
      id: 'u-acc',
      companyId: 'co-1',
      name: 'Accountant',
      email: 'acc@example.test',
      mustChangePassword: false,
      permissions: ['hr.payroll.read', 'hr.payroll.mark_paid', 'hr.payroll.payout.export', 'hr.payroll.tally.export'],
    });
    qcApproved.setQueryData(
      hrPayrollRunDetailQuery('run-1').queryKey,
      makeRunDetail({ status: 'approved', approvedByUserId: 'u-mgmt' }),
    );

    const approvedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/hr/payroll/run-1'] },
        React.createElement(
          QueryClientProvider,
          { client: qcApproved },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/hr/payroll/:id',
              element: React.createElement(PayrollRunDetailPage),
            }),
          ),
        ),
      ),
    );

    expect(approvedHtml).toContain('NEFT Payout (.xlsx)');
    expect(approvedHtml).toContain('Tally Voucher (.xml)');
    expect(approvedHtml).toContain('Mark Paid');
  });

  it('renders MyPayslipsPage for unlinked login and linked paid payslips', () => {
    const currentYear = new Date().getFullYear();

    const qcUnlinked = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcUnlinked.setQueryData(hrMyPayslipsQuery(currentYear).queryKey, {
      linkedEmployee: null,
      items: [],
    });
    qcUnlinked.setQueryData(hrMyAdvancesQuery().queryKey, {
      linkedEmployee: null,
      items: [],
    });

    const unlinkedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcUnlinked },
          React.createElement(MyPayslipsPage),
        ),
      ),
    );
    expect(unlinkedHtml).toContain('HR Profile Not Linked');

    const slip: HrMyPayslipDto = {
      lineId: 'line-1',
      payrollRunId: 'run-1',
      runNumber: 'PAY-2026-00001',
      year: currentYear,
      month: 4,
      yearMonth: `${currentYear}-04`,
      runType: 'regular',
      paymentDate: `${currentYear}-05-02`,
      paymentReference: 'NEFT-9901',
      daysInMonth: 30,
      payableDays: '30.0',
      lopDays: '0.0',
      grossEarnings: '26500.00',
      totalDeductions: '7240.00',
      advanceRecoveryAmount: '5000.00',
      netPay: '19260.00',
      payoutMode: 'bank_transfer',
      bankMaskedSnapshot: '••••4321',
      hasPayslipPdf: true,
    };

    const qcLinked = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcLinked.setQueryData(hrMyPayslipsQuery(currentYear).queryKey, {
      linkedEmployee: { id: 'emp-1', employeeCode: 'ENG-01', fullName: 'Rohan Engineer' },
      items: [slip],
    });
    qcLinked.setQueryData(hrMyAdvancesQuery().queryKey, {
      linkedEmployee: { id: 'emp-1', employeeCode: 'ENG-01', fullName: 'Rohan Engineer' },
      items: [makeAdvance()],
    });

    const linkedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcLinked },
          React.createElement(MyPayslipsPage),
        ),
      ),
    );
    expect(linkedHtml).toContain('PAY-2026-00001');
    expect(linkedHtml).toContain('ADV-2026-00001');
    expect(linkedHtml).toContain('ENG-01');
  });

  it('enforces Mark Paid segregation UI, displays excluded/switch warnings, and renders Tally ledger settings + Regular-only PayrollRunsPage', () => {
    const qcSelfApprover = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcSelfApprover.setQueryData(['auth', 'current-user'], {
      id: 'u-mgmt',
      companyId: 'co-1',
      name: 'Director',
      email: 'mgmt@example.test',
      mustChangePassword: false,
      permissions: ['hr.payroll.read', 'hr.payroll.mark_paid', 'hr.payroll.prepare'],
    });
    const detailWithWarnings = makeRunDetail({
      status: 'approved',
      preparedByUserId: 'u-hr',
      submittedByUserId: 'u-hr',
      approvedByUserId: 'u-mgmt',
    });
    detailWithWarnings.warnings.excludedNoStructureEmployees = [
      {
        employeeId: 'emp-9',
        employeeCode: 'INT-01',
        employeeName: 'Site Intern',
        employmentType: 'intern',
      },
    ];
    detailWithWarnings.warnings.statutorySwitchWarnings = [
      {
        employeeId: 'emp-1',
        employeeCode: 'ENG-01',
        employeeName: 'Rohan Engineer',
        disabledCompanySwitches: ['ESIC'],
      },
    ];
    qcSelfApprover.setQueryData(hrPayrollRunDetailQuery('run-1').queryKey, detailWithWarnings);

    const selfBlockedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/hr/payroll/run-1'] },
        React.createElement(
          QueryClientProvider,
          { client: qcSelfApprover },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/hr/payroll/:id',
              element: React.createElement(PayrollRunDetailPage),
            }),
          ),
        ),
      ),
    );
    expect(selfBlockedHtml).toContain('Mark Paid Restricted by Segregation of Duties');
    expect(selfBlockedHtml).toContain('INT-01');
    expect(selfBlockedHtml).toContain('ENG-01 [ESIC]');

    const qcSettings = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcSettings.setQueryData(['auth', 'current-user'], {
      id: 'u-hr',
      companyId: 'co-1',
      name: 'HR Manager',
      email: 'hr@example.test',
      mustChangePassword: false,
      permissions: ['hr.payroll.read', 'hr.payroll.prepare'],
    });
    qcSettings.setQueryData(hrStatutoryConfigQuery().queryKey, {
      config: {
        id: 'cfg-1',
        companyId: 'co-1',
        epfEnabled: false,
        epfWageCeiling: '25000.00',
        epsWageCeiling: '25000.00',
        epfEmployeeRate: '0.1200',
        epfEmployerRate: '0.1200',
        epsEmployerRate: '0.0833',
        edliRate: '0.0050',
        epfAdminRate: '0.0050',
        esicEnabled: false,
        esicWageCeiling: '21000.00',
        esicDisabledWageCeiling: '25000.00',
        esicEmployeeRate: '0.0075',
        esicEmployerRate: '0.0325',
        ptEnabled: false,
        ptStateCode: 'GJ',
        applyLateMarkPenalty: false,
        overtimeWageBasis: 'gross',
        overtimeRateMultiplier: '1.00',
        holidayWorkMultiplier: '0.00',
        weekOffWorkMultiplier: '0.00',
        tallyLedgerMapping: DEFAULT_TALLY_LEDGER_MAPPING,
        rowVersion: 1,
        updatedAt: '2026-04-01T00:00:00Z',
      },
      ptSlabs: [{ id: 's1', minGross: '0.00', maxGross: '12000.00', monthlyTax: '0.00', isActive: true, sortOrder: 1 }],
      lastApprovedOrPaidMonthEnd: null,
    });
    const settingsHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcSettings },
          React.createElement(StatutorySettingsPage),
        ),
      ),
    );
    expect(settingsHtml).toContain('Tally Salary Voucher Ledger Mapping');
    expect(settingsHtml).toContain('Gujarat PT ₹12,000 Boundary Verification');

    const qcRuns = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qcRuns.setQueryData(['auth', 'current-user'], {
      id: 'u-hr',
      companyId: 'co-1',
      name: 'HR Manager',
      email: 'hr@example.test',
      mustChangePassword: false,
      permissions: ['hr.payroll.read', 'hr.payroll.prepare'],
    });
    qcRuns.setQueryData(hrPayrollRunsQuery({ year: new Date().getFullYear(), status: '' }).queryKey, []);
    const runsHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          QueryClientProvider,
          { client: qcRuns },
          React.createElement(PayrollRunsPage),
        ),
      ),
    );
    expect(runsHtml).toContain('Payroll Runs');
    expect(runsHtml).not.toContain('off_cycle');
  });
});
