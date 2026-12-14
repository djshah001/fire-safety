import { describe, expect, it, vi } from 'vitest';
import {
  accountantPermissionCodes,
  hrManagerPermissionCodes,
  managementPermissionCodes,
} from '../../core/security/permissions.js';
import type { AuthenticatedPrincipal } from '../auth/auth.types.js';
import * as attendanceRepoModule from './attendance.repository.js';
import { AttendanceService } from './attendance.service.js';
import * as dualApprovalModule from '../platform/dualApproval.service.js';
import * as auditWriterModule from '../platform/auditWriter.js';
import { formatPiiFreeApprovalSummary } from '../platform/platform.jobs.js';
import { buildPayslipHtml, formatInrAmountInWords } from '../../infrastructure/documents/payslip.template.js';
import * as payrollRepoModule from './payroll.repository.js';
import {
  createSalaryStructureSchema,
  updatePtSlabsSchema,
} from './payroll.schemas.js';
import { PayrollService } from './payroll.service.js';

const COMPANY_ID = '11111111-1111-4111-8111-111111111111';
const HR_USER_ID = '22222222-2222-4222-8222-222222222201';
const MGMT_USER_ID = '22222222-2222-4222-8222-222222222202';
const ENG_USER_ID = '22222222-2222-4222-8222-222222222203';
const ADMIN_USER_ID = '22222222-2222-4222-8222-222222222205';

const HR_EMP_ID = '33333333-3333-4333-8333-333333333301';
const ENG_EMP_ID = '33333333-3333-4333-8333-333333333303';
const ADMIN_EMP_ID = '33333333-3333-4333-8333-333333333305';

function makePrincipal(
  userId: string,
  permissions: readonly string[],
): AuthenticatedPrincipal {
  return {
    userId,
    companyId: COMPANY_ID,
    name: `User ${userId.slice(-4)}`,
    email: `${userId.slice(-4)}@example.test`,
    mustChangePassword: false,
    sessionId: 'sess-payroll-1',
    grants: permissions.map((permissionCode) => ({
      permissionCode,
      scopeKind: 'company',
      scopeId: null,
      source: 'direct',
    })),
  };
}

function makeFakeDatabase() {
  const tx = {
    execute: vi.fn(async () => ({ rows: [] })),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnValue({
        onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
        returning: vi.fn().mockResolvedValue([]),
      }),
    }),
  };
  const dbMock = {
    transaction: vi.fn(async (cb: (t: unknown) => Promise<unknown>) => cb(tx)),
  };
  return { dbMock: dbMock as unknown as ConstructorParameters<typeof PayrollService>[0], tx };
}

describe('payroll.service — Stage 4b1 (Statutory, Salary Structures & Advances)', () => {
  it('validates 1st-of-month salary effective dates and rejects overlapping PT slabs', () => {
    expect(
      createSalaryStructureSchema.safeParse({
        employeeId: ENG_EMP_ID,
        effectiveFrom: '2026-04-15',
        basicSalary: '15000.00',
      }).success,
    ).toBe(false);

    expect(
      updatePtSlabsSchema.safeParse({
        slabs: [
          { minGross: '0.00', maxGross: '12000.00', monthlyTax: '0.00', isActive: true },
          { minGross: '12000.00', maxGross: null, monthlyTax: '200.00', isActive: true },
        ],
      }).success,
    ).toBe(false);

    expect(
      updatePtSlabsSchema.safeParse({
        slabs: [
          { minGross: '0.00', maxGross: '12000.00', monthlyTax: '0.00', isActive: true },
          { minGross: '12000.01', maxGross: null, monthlyTax: '200.00', isActive: true },
        ],
      }).success,
    ).toBe(true);
  });

  it('blocks non-admin self-edit on salary structures and blocks paid-period effectiveFrom', async () => {
    const { dbMock } = makeFakeDatabase();
    const service = new PayrollService(dbMock);

    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findEmployeeById: vi.fn(async () => ({
        emp: {
          id: HR_EMP_ID,
          companyId: COMPANY_ID,
          userId: HR_USER_ID,
          employeeCode: 'HR-001',
          fullName: 'HR User',
          employmentStatus: 'active',
          joiningDate: '2025-01-01',
        },
        departmentName: 'HR & Admin',
        designationName: 'HR Manager',
      })),
      findLastApprovedOrPaidMonthEnd: vi.fn(async () => '2026-03-31'),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    await expect(
      service.createSalaryStructure(
        hrPrincipal,
        {
          employeeId: HR_EMP_ID,
          effectiveFrom: '2026-04-01',
          basicSalary: '20000.00',
          dearnessAllowance: '0.00',
          hra: '8000.00',
          conveyanceAllowance: '0.00',
          specialAllowance: '2000.00',
          otherFixedAllowance: '0.00',
          pfApplicable: true,
          pfCappedAtCeiling: true,
          epsEligible: true,
          esicApplicable: false,
          isDisabledEmployee: false,
          ptApplicable: true,
          defaultPayoutMode: 'bank_transfer',
        },
        'req-self-sal',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findEmployeeById: vi.fn(async () => ({
        emp: {
          id: ENG_EMP_ID,
          companyId: COMPANY_ID,
          userId: ENG_USER_ID,
          employeeCode: 'ENG-001',
          fullName: 'Site Eng',
          employmentStatus: 'active',
          joiningDate: '2025-01-01',
        },
        departmentName: 'Execution',
        designationName: 'Engineer',
      })),
      findLastApprovedOrPaidMonthEnd: vi.fn(async () => '2026-03-31'),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    await expect(
      service.createSalaryStructure(
        hrPrincipal,
        {
          employeeId: ENG_EMP_ID,
          effectiveFrom: '2026-03-01',
          basicSalary: '20000.00',
          dearnessAllowance: '0.00',
          hra: '8000.00',
          conveyanceAllowance: '0.00',
          specialAllowance: '2000.00',
          otherFixedAllowance: '0.00',
          pfApplicable: true,
          pfCappedAtCeiling: true,
          epsEligible: true,
          esicApplicable: false,
          isDisabledEmployee: false,
          ptApplicable: true,
          defaultPayoutMode: 'bank_transfer',
        },
        'req-paid-sal',
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'SALARY_EFFECTIVE_DATE_IN_PAID_PERIOD',
    });

    vi.restoreAllMocks();
  });

  it('enforces advance anti-self-approval, admin dual-approval countersign, ledger settlement, and exit guard', async () => {
    const { dbMock } = makeFakeDatabase();
    const service = new PayrollService(dbMock);

    const mgmtPrincipal = makePrincipal(MGMT_USER_ID, managementPermissionCodes);
    const adminPrincipal = makePrincipal(ADMIN_USER_ID, ['system.access.all']);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const accPrincipal = makePrincipal(MGMT_USER_ID, accountantPermissionCodes);

    expect(accPrincipal.grants.map((g) => g.permissionCode)).toContain('hr.advance.approve');

    const insertedLedger: Array<Record<string, unknown>> = [];
    const baseAdvance = {
      id: '66666666-6666-4666-8666-666666666601',
      companyId: COMPANY_ID,
      advanceNumber: 'ADV-2026-00001',
      employeeId: ENG_EMP_ID,
      principalAmount: '600000.00',
      monthlyEmiAmount: '50000.00',
      remainingBalance: '600000.00',
      status: 'pending' as const,
      disbursedAt: null,
      recoveryStartMonth: '2026-04',
      reason: 'Medical family emergency support',
      requestedByUserId: MGMT_USER_ID,
      approvedByUserId: null,
      approvedAt: null,
      decisionReason: null,
      rowVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      lockAdvanceById: vi.fn(async () => baseAdvance),
      findEmployeeById: vi.fn(async () => ({
        emp: {
          id: ENG_EMP_ID,
          companyId: COMPANY_ID,
          userId: ENG_USER_ID,
          employeeCode: 'ENG-001',
          fullName: 'Site Eng',
          employmentStatus: 'active',
          joiningDate: '2025-01-01',
        },
        departmentName: 'Execution',
        designationName: 'Engineer',
      })),
      updateAdvance: vi.fn(async (_cid, _id, _ver, patch) => ({
        ...baseAdvance,
        ...patch,
        rowVersion: 2,
      })),
      insertAdvanceLedgerEntry: vi.fn(async (values) => {
        insertedLedger.push(values);
        return { ...values, id: '77777777-7777-4777-8777-777777777701', createdAt: new Date() };
      }),
      hasOpenAdvancesForEmployee: vi.fn(async () => true),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    // Non-admin requester cannot approve their own submitted advance
    await expect(
      service.decideAdvance(
        mgmtPrincipal,
        baseAdvance.id,
        { decision: 'approved', expectedVersion: 1 },
        'req-self-adv',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Admin self-approval above threshold delegates to assertAdminDualApprovalInTx
    const adminSelfAdv = { ...baseAdvance, requestedByUserId: ADMIN_USER_ID, employeeId: ADMIN_EMP_ID };
    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      lockAdvanceById: vi.fn(async () => adminSelfAdv),
      findEmployeeById: vi.fn(async () => ({
        emp: {
          id: ADMIN_EMP_ID,
          companyId: COMPANY_ID,
          userId: ADMIN_USER_ID,
          employeeCode: 'ADM-001',
          fullName: 'Admin User',
          employmentStatus: 'active',
          joiningDate: '2025-01-01',
        },
        departmentName: 'Management',
        designationName: 'Director',
      })),
      hasOpenAdvancesForEmployee: vi.fn(async () => true),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    const dualSpy = vi
      .spyOn(dualApprovalModule, 'assertAdminDualApprovalInTx')
      .mockRejectedValueOnce(Object.assign(new Error('DUAL_APPROVAL_REQUIRED'), { statusCode: 409, code: 'DUAL_APPROVAL_REQUIRED' }));

    await expect(
      service.decideAdvance(
        adminPrincipal,
        adminSelfAdv.id,
        { decision: 'approved', expectedVersion: 1 },
        'req-admin-dual-adv',
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'DUAL_APPROVAL_REQUIRED' });
    expect(dualSpy).toHaveBeenCalledTimes(1);

    // Repay settles active advance cleanly
    const activeAdv = { ...baseAdvance, status: 'active' as const, remainingBalance: '5000.00', requestedByUserId: HR_USER_ID };
    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      lockAdvanceById: vi.fn(async () => activeAdv),
      findEmployeeById: vi.fn(async () => ({
        emp: {
          id: ENG_EMP_ID,
          companyId: COMPANY_ID,
          userId: ENG_USER_ID,
          employeeCode: 'ENG-001',
          fullName: 'Site Eng',
          employmentStatus: 'active',
          joiningDate: '2025-01-01',
        },
        departmentName: 'Execution',
        designationName: 'Engineer',
      })),
      updateAdvance: vi.fn(async (_cid, _id, _ver, patch) => ({
        ...activeAdv,
        ...patch,
        rowVersion: 2,
      })),
      insertAdvanceLedgerEntry: vi.fn(async (values) => {
        insertedLedger.push(values);
        return { ...values, id: '77777777-7777-4777-8777-777777777702', createdAt: new Date() };
      }),
      listActiveEmployeeAdvancesForExit: vi.fn(async () => [
        { id: activeAdv.id, advanceNumber: activeAdv.advanceNumber, remainingBalance: '2500.00' },
      ]),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    const settled = await service.repayAdvance(
      hrPrincipal,
      activeAdv.id,
      { amount: '5000.00', reason: 'Full cash settlement', expectedVersion: 1 },
      'req-repay',
    );
    expect(settled.status).toBe('settled');
    expect(settled.remainingBalance).toBe('0.00');
    expect(insertedLedger.at(-1)).toMatchObject({
      entryType: 'manual_repayment',
      amountDelta: '-5000.00',
      balanceAfter: '0.00',
    });

    await expect(
      service.acknowledgeOpenAdvancesForExitInTx(dbMock!, hrPrincipal, ENG_EMP_ID, false, 'req-exit-1'),
    ).rejects.toMatchObject({ statusCode: 409, code: 'OPEN_EMPLOYEE_ADVANCES_REQUIRE_ACKNOWLEDGMENT' });

    const auditExitSpy = vi.spyOn(auditWriterModule, 'recordAuditEvent').mockResolvedValue(null as never);
    await service.acknowledgeOpenAdvancesForExitInTx(dbMock!, hrPrincipal, ENG_EMP_ID, true, 'req-exit-2');
    expect(auditExitSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'hr.employee.exited_with_open_advances' }),
    );

    vi.restoreAllMocks();
  });
});

describe('payroll.service — Stage 4b2 (Payroll Runs, Unlock Guard, NEFT & Tally)', () => {
  it('blocks payroll generation when attendance is unlocked and blocks HR-2 unlockMonth when payroll exists', async () => {
    const { dbMock } = makeFakeDatabase();
    const payrollService = new PayrollService(dbMock);
    const attService = new AttendanceService(dbMock);

    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const mgmtPrincipal = makePrincipal(MGMT_USER_ID, managementPermissionCodes);

    vi.spyOn(attendanceRepoModule, 'acquireAttendanceMonthLocks').mockResolvedValue(undefined);
    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findAttendanceMonthLock: vi.fn(async () => null),
      hasNonCancelledPayrollRunForMonth: vi.fn(async () => true),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    vi.spyOn(attendanceRepoModule, 'createAttendanceRepository').mockReturnValue({
      acquireExclusiveMonthLock: vi.fn(async () => undefined),
      findMonthLock: vi.fn(async () => ({
        id: '88888888-8888-4888-8888-888888888801',
        companyId: COMPANY_ID,
        year: 2026,
        month: 4,
        status: 'locked',
      })),
    } as unknown as ReturnType<typeof attendanceRepoModule.createAttendanceRepository>);

    await expect(
      payrollService.generatePayrollRun(hrPrincipal, { year: 2026, month: 4, runType: 'regular' }, 'req-unlocked'),
    ).rejects.toMatchObject({ statusCode: 409, code: 'ATTENDANCE_MONTH_NOT_LOCKED' });

    await expect(
      attService.unlockMonth(mgmtPrincipal, 2026, 4, 'Reopen after payroll exists', 'req-unlock-guard'),
    ).rejects.toMatchObject({ statusCode: 409, code: 'PAYROLL_RUN_EXISTS_FOR_MONTH' });

    vi.restoreAllMocks();
  });

  it('blocks submit for missing salary, missed punches, or negative netBeforeAdvance, and enforces dual-approval + advance commit on approve', async () => {
    const { dbMock } = makeFakeDatabase();
    const service = new PayrollService(dbMock);
    const hrPrincipal = makePrincipal(HR_USER_ID, hrManagerPermissionCodes);
    const adminPrincipal = makePrincipal(ADMIN_USER_ID, ['system.access.all']);

    const runId = '99999999-9999-4999-8999-999999999901';
    const baseRun = {
      id: runId,
      companyId: COMPANY_ID,
      runNumber: 'PAY-2026-00001',
      year: 2026,
      month: 4,
      runType: 'regular' as const,
      status: 'draft' as const,
      employeeCount: 1,
      totalGrossEarnings: '30000.00',
      totalEmployeeDeductions: '5000.00',
      totalAdvanceRecoveries: '2000.00',
      totalNetPay: '600000.00',
      totalEmployerContributions: '3000.00',
      statutoryConfigSnapshotJsonb: {},
      preparedByUserId: HR_USER_ID,
      submittedByUserId: null,
      submittedAt: null,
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
      rowVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const baseLine = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      companyId: COMPANY_ID,
      payrollRunId: runId,
      employeeId: ENG_EMP_ID,
      salaryStructureId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      daysInMonth: 30,
      employedDays: 30,
      nonEmployedDays: 0,
      payableDays: '30.0',
      lopDays: '0.0',
      paidLeaveDays: '0.0',
      unpaidLeaveDays: '0.0',
      latePenaltyDays: '0.0',
      unresolvedMissedPunchDays: 0,
      overtimeMinutes: 0,
      workedOnHolidayDays: 0,
      workedOnWeekOffDays: 0,
      earnedBasic: '15000.00',
      earnedDa: '0.00',
      earnedHra: '6000.00',
      earnedConveyance: '0.00',
      earnedSpecial: '9000.00',
      earnedOtherFixed: '0.00',
      overtimePay: '0.00',
      holidayWorkPay: '0.00',
      weekOffWorkPay: '0.00',
      positiveAdjustmentsTotal: '0.00',
      grossEarnings: '30000.00',
      pfWages: '24000.00',
      epsWages: '24000.00',
      edliWages: '24000.00',
      empEpf: '2880.00',
      esicWages: '0.00',
      empEsic: '0.00',
      ptAmount: '200.00',
      tdsAmount: '0.00',
      negativeAdjustmentsTotal: '0.00',
      netBeforeAdvance: '26920.00',
      advanceRecoveryAmount: '2000.00',
      totalDeductions: '5080.00',
      netPay: '24920.00',
      emprEpf: '881.00',
      emprEps: '1999.00',
      emprEdli: '120.00',
      epfAdminCharges: '120.00',
      emprEsic: '0.00',
      totalEmployerContributions: '3120.00',
      plannedAdvanceRecoveriesJsonb: [
        {
          advanceId: '66666666-6666-4666-8666-666666666601',
          advanceNumber: 'ADV-2026-00001',
          scheduledAmount: '2000.00',
          actualAmount: '2000.00',
          expectedRemainingBalance: '10000.00',
        },
      ],
      payoutMode: 'bank_transfer' as const,
      holdReason: null,
      employeeCodeSnapshot: 'ENG-001',
      employeeNameSnapshot: 'Site Eng',
      departmentNameSnapshot: 'Execution',
      designationNameSnapshot: 'Engineer',
      panSnapshot: 'ABCDE1234F',
      pfUanSnapshot: null,
      esicNumberSnapshot: null,
      bankVerificationStatusSnapshot: 'verified',
      bankMaskedSnapshot: 'SBI ••••••••4321 (SBIN0001234)',
      payslipStorageName: null,
      payslipChecksumSha256: null,
      payslipGeneratedAt: null,
      rowVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    vi.spyOn(attendanceRepoModule, 'acquireAttendanceMonthLocks').mockResolvedValue(undefined);
    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findPayrollRunById: vi.fn(async () => baseRun),
      lockPayrollRunById: vi.fn(async () => baseRun),
      findAttendanceMonthLock: vi.fn(async () => ({ status: 'locked' })),
      listAdjustmentsForRun: vi.fn(async () => []),
      listPayrollLinesForRun: vi.fn(async () => [
        {
          line: { ...baseLine, salaryStructureId: null },
          employeeCode: 'ENG-001',
          employeeName: 'Site Eng',
          departmentName: 'Execution',
          designationName: 'Engineer',
        },
      ]),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    await expect(
      service.submitPayrollRun(hrPrincipal, runId, 1, 'req-missing-sal'),
    ).rejects.toMatchObject({ statusCode: 422, code: 'MISSING_SALARY_STRUCTURES' });

    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findPayrollRunById: vi.fn(async () => baseRun),
      lockPayrollRunById: vi.fn(async () => baseRun),
      findAttendanceMonthLock: vi.fn(async () => ({ status: 'locked' })),
      listAdjustmentsForRun: vi.fn(async () => []),
      listPayrollLinesForRun: vi.fn(async () => [
        {
          line: { ...baseLine, unresolvedMissedPunchDays: 2 },
          employeeCode: 'ENG-001',
          employeeName: 'Site Eng',
          departmentName: 'Execution',
          designationName: 'Engineer',
        },
      ]),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    await expect(
      service.submitPayrollRun(hrPrincipal, runId, 1, 'req-missed-punch'),
    ).rejects.toMatchObject({ statusCode: 422, code: 'UNRESOLVED_MISSED_PUNCHES' });

    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findPayrollRunById: vi.fn(async () => baseRun),
      lockPayrollRunById: vi.fn(async () => baseRun),
      findAttendanceMonthLock: vi.fn(async () => ({ status: 'locked' })),
      listAdjustmentsForRun: vi.fn(async () => []),
      listPayrollLinesForRun: vi.fn(async () => [
        {
          line: { ...baseLine, netBeforeAdvance: '-500.00', netPay: '0.00' },
          employeeCode: 'ENG-001',
          employeeName: 'Site Eng',
          departmentName: 'Execution',
          designationName: 'Engineer',
        },
      ]),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    await expect(
      service.submitPayrollRun(hrPrincipal, runId, 1, 'req-neg-net'),
    ).rejects.toMatchObject({ statusCode: 422, code: 'NEGATIVE_NET_BEFORE_ADVANCE' });

    // Non-admin who approved or prepared run cannot mark it paid
    const mgmtPrincipal = makePrincipal(MGMT_USER_ID, managementPermissionCodes);
    const approvedByMgmtRun = {
      ...baseRun,
      status: 'approved' as const,
      preparedByUserId: HR_USER_ID,
      submittedByUserId: HR_USER_ID,
      approvedByUserId: MGMT_USER_ID,
    };
    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findPayrollRunById: vi.fn(async () => approvedByMgmtRun),
      lockPayrollRunById: vi.fn(async () => approvedByMgmtRun),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);
    await expect(
      service.markPayrollPaid(
        mgmtPrincipal,
        runId,
        { paymentDate: '2026-05-01', expectedVersion: 1 },
        'req-mark-paid-self',
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Dual approval enforced on admin self-approve above threshold
    const adminSubmittedRun = {
      ...baseRun,
      status: 'submitted' as const,
      preparedByUserId: ADMIN_USER_ID,
      submittedByUserId: ADMIN_USER_ID,
    };
    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findPayrollRunById: vi.fn(async () => adminSubmittedRun),
      lockPayrollRunById: vi.fn(async () => adminSubmittedRun),
      findAttendanceMonthLock: vi.fn(async () => ({ status: 'locked' })),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    const dualSpy = vi
      .spyOn(dualApprovalModule, 'assertAdminDualApprovalInTx')
      .mockRejectedValueOnce(
        Object.assign(new Error('DUAL_APPROVAL_REQUIRED'), {
          statusCode: 409,
          code: 'DUAL_APPROVAL_REQUIRED',
        }),
      );

    await expect(
      service.decidePayrollRun(
        adminPrincipal,
        runId,
        { decision: 'approved', expectedVersion: 1 },
        'req-dual-pay',
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'DUAL_APPROVAL_REQUIRED' });
    expect(dualSpy).toHaveBeenCalledTimes(1);

    // NEFT export skips unverified bank accounts & audits without raw account numbers
    const auditEvents: Array<Record<string, unknown>> = [];
    vi.spyOn(auditWriterModule, 'recordAuditEvent').mockImplementation(async (_exec, ev) => {
      auditEvents.push(ev as unknown as Record<string, unknown>);
      return null;
    });
    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findPayrollRunById: vi.fn(async () => ({ ...baseRun, status: 'approved' as const })),
      listPayrollLinesForRun: vi.fn(async () => [
        {
          line: baseLine,
          employeeCode: 'ENG-001',
          employeeName: 'Site Eng',
          employeeBankAccountHolderName: 'Site Eng',
          employeeBankName: 'SBI',
          employeeBankAccountNumber: '98765432101234',
          employeeBankIfscCode: 'SBIN0001234',
          employeeBankVerificationStatus: 'verified',
          departmentName: 'Execution',
          designationName: 'Engineer',
        },
        {
          line: {
            ...baseLine,
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
            employeeId: '33333333-3333-4333-8333-333333333309',
            bankVerificationStatusSnapshot: 'pending_verification',
          },
          employeeCode: 'ENG-002',
          employeeName: 'Unverified Eng',
          employeeBankAccountHolderName: 'Unverified Eng',
          employeeBankName: 'HDFC',
          employeeBankAccountNumber: '11223344556677',
          employeeBankIfscCode: 'HDFC0001234',
          employeeBankVerificationStatus: 'pending_verification',
          departmentName: 'Execution',
          designationName: 'Helper',
        },
      ]),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    const neft = await service.exportNeftPayout(hrPrincipal, runId, 'csv', 'req-neft');
    expect(neft.exportedCount).toBe(1);
    expect(neft.skippedUnverifiedCount).toBe(1);
    expect(neft.bytes.toString('utf8')).toContain('98765432101234');
    expect(neft.bytes.toString('utf8')).not.toContain('11223344556677');
    expect(auditEvents[0]?.action).toBe('hr.payroll.payout_exported');
    expect(JSON.stringify(auditEvents[0])).not.toContain('98765432101234');

    vi.restoreAllMocks();
  });
});

describe('payroll.service — Stage 4c (Payslip Templates, Paid-Only Self Access & Escalations)', () => {
  it('renders payslip HTML with provisional banner, masked bank account, and INR words without raw bank numbers', () => {
    expect(formatInrAmountInWords('24920.00')).toBe('INR Twenty Four Thousand Nine Hundred Twenty Only');
    const html = buildPayslipHtml({
      companyName: 'Fire Safety',
      isProductionCommercialEnabled: false,
      runNumber: 'PAY-2026-00001',
      year: 2026,
      month: 4,
      paymentDate: '2026-05-01',
      paymentReference: 'NEFT-001',
      employeeCode: 'ENG-001',
      employeeName: 'Site Eng',
      departmentName: 'Execution',
      designationName: 'Engineer',
      panMaskedOrStat: 'ABCDE1234F',
      pfUan: '100998877665',
      esicNumber: null,
      bankAccountMasked: '••••••••4321',
      bankIfscCode: 'SBIN0001234',
      bankName: 'SBI',
      daysInMonth: 30,
      employedDays: 30,
      payableDays: '30.0',
      lopDays: '0.0',
      paidLeaveDays: '0.0',
      earnedBasic: '15000.00',
      earnedDa: '0.00',
      earnedHra: '6000.00',
      earnedConveyance: '0.00',
      earnedSpecial: '9000.00',
      earnedOtherFixed: '0.00',
      overtimePay: '0.00',
      holidayWorkPay: '0.00',
      weekOffWorkPay: '0.00',
      positiveAdjustmentsTotal: '0.00',
      grossEarnings: '30000.00',
      empEpf: '2880.00',
      empEsic: '0.00',
      ptAmount: '200.00',
      tdsAmount: '0.00',
      negativeAdjustmentsTotal: '0.00',
      advanceRecoveryAmount: '2000.00',
      totalDeductions: '5080.00',
      netPay: '24920.00',
      emprEpf: '881.00',
      emprEps: '1999.00',
      emprEdli: '120.00',
      epfAdminCharges: '120.00',
      emprEsic: '0.00',
      totalEmployerContributions: '3120.00',
      adjustments: [],
    });
    expect(html).toContain('PROVISIONAL / DEMO PAYSLIP');
    expect(html).toContain('••••••••4321');
    expect(html).toContain('Employer Statutory Contributions (Not Deducted from Net Pay)');
    expect(html).not.toContain('9876543210');
  });

  it('hides draft/submitted/approved payslips on self-service GET /me/payslips and returns 404 on unpaid downloads', async () => {
    const { dbMock } = makeFakeDatabase();
    const service = new PayrollService(dbMock);
    const engPrincipal = makePrincipal(ENG_USER_ID, ['hr.payslip.self.read']);

    vi.spyOn(payrollRepoModule, 'createPayrollRepository').mockReturnValue({
      findEmployeeByUserId: vi.fn(async () => ({
        id: ENG_EMP_ID,
        employeeCode: 'ENG-001',
        fullName: 'Site Eng',
      })),
      listMyPaidPayslips: vi.fn(async () => []),
      findMyPaidPayslipByLineId: vi.fn(async () => null),
    } as unknown as ReturnType<typeof payrollRepoModule.createPayrollRepository>);

    const listRes = await service.listMyPaidPayslips(engPrincipal, 2026);
    expect(listRes.items).toEqual([]);

    await expect(
      service.getMyPayslipFile(engPrincipal, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
    ).rejects.toMatchObject({ statusCode: 404 });

    expect(formatPiiFreeApprovalSummary('hr_payroll_run', 'PAY-2026-00001', 2)).toBe(
      'Payroll run PAY-2026-00001 awaiting approval — 2 business days',
    );
    expect(formatPiiFreeApprovalSummary('hr_employee_advance', 'ADV-2026-00001', 1)).toBe(
      'Employee advance ADV-2026-00001 awaiting approval — 1 business day',
    );

    vi.restoreAllMocks();
  });
});
