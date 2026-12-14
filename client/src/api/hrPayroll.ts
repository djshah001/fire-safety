import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type HrOvertimeWageBasis = 'basic' | 'gross';
export type HrSalaryPayoutMode = 'bank_transfer' | 'cheque_cash';
export type HrPayrollLinePayoutMode = 'bank_transfer' | 'cheque_cash' | 'hold';
export type HrAdvanceStatus = 'pending' | 'active' | 'settled' | 'rejected' | 'cancelled';
export type HrAdvanceLedgerEntryType =
  | 'disbursement'
  | 'payroll_recovery'
  | 'manual_repayment'
  | 'waiver';
export type HrPayrollRunType = 'regular';

export type TallyLedgerMapping = {
  salaryExpenseLedger: string;
  employerEpfExpenseLedger: string;
  employerEsicExpenseLedger: string;
  netSalaryPayableLedger: string;
  epfPayableLedger: string;
  esicPayableLedger: string;
  ptPayableLedger: string;
  tdsPayableLedger: string;
  employeeAdvanceLedger: string;
};

export const DEFAULT_TALLY_LEDGER_MAPPING: TallyLedgerMapping = {
  salaryExpenseLedger: 'Salary Expense',
  employerEpfExpenseLedger: 'Employer EPF & EDLI Expense',
  employerEsicExpenseLedger: 'Employer ESIC Expense',
  netSalaryPayableLedger: 'Salary Payable',
  epfPayableLedger: 'EPF & EPS Payable',
  esicPayableLedger: 'ESIC Payable',
  ptPayableLedger: 'Professional Tax Payable',
  tdsPayableLedger: 'TDS Payable - Salary',
  employeeAdvanceLedger: 'Staff Advances',
};
export type HrPayrollRunStatus = 'draft' | 'submitted' | 'approved' | 'paid' | 'cancelled';
export type HrPayrollAdjustmentType =
  | 'arrears'
  | 'bonus'
  | 'site_allowance'
  | 'reimbursement'
  | 'other_earning'
  | 'penalty'
  | 'other_deduction';

export type HrStatutoryConfigDto = {
  id: string;
  companyId: string;
  epfEnabled: boolean;
  epfWageCeiling: string;
  epsWageCeiling: string;
  epfEmployeeRate: string;
  epfEmployerRate: string;
  epsEmployerRate: string;
  edliRate: string;
  epfAdminRate: string;
  esicEnabled: boolean;
  esicWageCeiling: string;
  esicDisabledWageCeiling: string;
  esicEmployeeRate: string;
  esicEmployerRate: string;
  ptEnabled: boolean;
  ptStateCode: string;
  applyLateMarkPenalty: boolean;
  overtimeWageBasis: HrOvertimeWageBasis;
  overtimeRateMultiplier: string;
  holidayWorkMultiplier: string;
  weekOffWorkMultiplier: string;
  tallyLedgerMapping: TallyLedgerMapping;
  rowVersion: number;
  updatedAt: string;
};

export type HrPtSlabDto = {
  id: string;
  minGross: string;
  maxGross: string | null;
  monthlyTax: string;
  isActive: boolean;
  sortOrder: number;
};

export type HrStatutorySettingsResponse = {
  config: HrStatutoryConfigDto;
  ptSlabs: HrPtSlabDto[];
  lastApprovedOrPaidMonthEnd: string | null;
};

export type HrSalaryStructureDto = {
  id: string;
  companyId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  employmentStatus?: string;
  effectiveFrom: string;
  basicSalary: string;
  dearnessAllowance: string;
  hra: string;
  conveyanceAllowance: string;
  specialAllowance: string;
  otherFixedAllowance: string;
  monthlyGross: string;
  basicBelowFiftyPercent: boolean;
  pfApplicable: boolean;
  pfCappedAtCeiling: boolean;
  epsEligible: boolean;
  esicApplicable: boolean;
  isDisabledEmployee: boolean;
  ptApplicable: boolean;
  defaultPayoutMode: HrSalaryPayoutMode;
  notes: string | null;
  isActive: boolean;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type HrEmployeeAdvanceDto = {
  id: string;
  companyId: string;
  advanceNumber: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUserId: string | null;
  departmentName: string | null;
  principalAmount: string;
  monthlyEmiAmount: string;
  remainingBalance: string;
  status: HrAdvanceStatus;
  disbursedAt: string | null;
  recoveryStartMonth: string;
  reason: string;
  requestedByUserId: string;
  requestedByName: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  decisionReason: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type HrAdvanceLedgerEntryDto = {
  id: string;
  advanceId: string;
  entryType: HrAdvanceLedgerEntryType;
  amountDelta: string;
  balanceAfter: string;
  payrollRunId: string | null;
  payrollRunNumber: string | null;
  reason: string;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
};

export type HrPayrollRunSummaryDto = {
  id: string;
  companyId: string;
  runNumber: string;
  year: number;
  month: number;
  yearMonth: string;
  runType: HrPayrollRunType;
  status: HrPayrollRunStatus;
  employeeCount: number;
  totalGrossEarnings: string;
  totalEmployeeDeductions: string;
  totalAdvanceRecoveries: string;
  totalNetPay: string;
  totalEmployerContributions: string;
  preparedByUserId: string;
  preparedByName: string | null;
  submittedByUserId: string | null;
  submittedAt: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  approvalNotes: string | null;
  paidByUserId: string | null;
  paidAt: string | null;
  paymentDate: string | null;
  paymentReference: string | null;
  cancelledByUserId: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type HrPayrollLineAdjustmentDto = {
  id: string;
  adjustmentType: HrPayrollAdjustmentType;
  direction: 'earning' | 'deduction';
  isEsicTaxable: boolean;
  amount: string;
  description: string;
  createdAt: string;
};

export type HrPayrollPlannedAdvanceRecoveryDto = {
  advanceId: string;
  advanceNumber: string;
  scheduledAmount: string;
  actualAmount: string;
  skippedReason?: string | null;
};

export type HrPayrollLineDto = {
  id: string;
  payrollRunId: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  designationName: string | null;
  salaryStructureId: string | null;
  daysInMonth: number;
  employedDays: number;
  nonEmployedDays: number;
  payableDays: string;
  lopDays: string;
  paidLeaveDays: string;
  unpaidLeaveDays: string;
  latePenaltyDays: string;
  unresolvedMissedPunchDays: number;
  overtimeMinutes: number;
  workedOnHolidayDays: number;
  workedOnWeekOffDays: number;
  earnedBasic: string;
  earnedDa: string;
  earnedHra: string;
  earnedConveyance: string;
  earnedSpecial: string;
  earnedOtherFixed: string;
  overtimePay: string;
  holidayWorkPay: string;
  weekOffWorkPay: string;
  positiveAdjustmentsTotal: string;
  grossEarnings: string;
  pfWages: string;
  epsWages: string;
  edliWages: string;
  empEpf: string;
  esicWages: string;
  empEsic: string;
  ptAmount: string;
  tdsAmount: string;
  negativeAdjustmentsTotal: string;
  netBeforeAdvance: string;
  isNegativeNetBeforeAdvance: boolean;
  advanceRecoveryAmount: string;
  totalDeductions: string;
  netPay: string;
  emprEpf: string;
  emprEps: string;
  emprEdli: string;
  epfAdminCharges: string;
  emprEsic: string;
  totalEmployerContributions: string;
  plannedAdvanceRecoveries: HrPayrollPlannedAdvanceRecoveryDto[];
  payoutMode: HrPayrollLinePayoutMode;
  holdReason: string | null;
  bankVerificationStatusSnapshot: string;
  bankMaskedSnapshot: string | null;
  hasPayslipPdf: boolean;
  payslipGeneratedAt: string | null;
  rowVersion: number;
  adjustments: HrPayrollLineAdjustmentDto[];
};

export type HrPayrollRunDetailDto = {
  run: HrPayrollRunSummaryDto & {
    statutoryConfigSnapshot: Record<string, unknown>;
  };
  lines: HrPayrollLineDto[];
  warnings: {
    missingSalaryEmployees: Array<{ employeeId: string; employeeCode: string; employeeName: string }>;
    missedPunchEmployees: Array<{
      employeeId: string;
      employeeCode: string;
      employeeName: string;
      unresolvedMissedPunchDays: number;
    }>;
    unverifiedBankEmployees: Array<{
      employeeId: string;
      employeeCode: string;
      employeeName: string;
      bankVerificationStatus: string;
    }>;
    negativeNetEmployees: Array<{
      employeeId: string;
      employeeCode: string;
      employeeName: string;
      netBeforeAdvance: string;
    }>;
    excludedNoStructureEmployees: Array<{
      employeeId: string;
      employeeCode: string;
      employeeName: string;
      employmentType: string;
    }>;
    statutorySwitchWarnings: Array<{
      employeeId: string;
      employeeCode: string;
      employeeName: string;
      disabledCompanySwitches: Array<'EPF' | 'ESIC' | 'PT'>;
    }>;
  };
};

export type HrMyPayslipDto = {
  lineId: string;
  payrollRunId: string;
  runNumber: string;
  year: number;
  month: number;
  yearMonth: string;
  runType: HrPayrollRunType;
  paymentDate: string | null;
  paymentReference: string | null;
  daysInMonth: number;
  payableDays: string;
  lopDays: string;
  grossEarnings: string;
  totalDeductions: string;
  advanceRecoveryAmount: string;
  netPay: string;
  payoutMode: HrPayrollLinePayoutMode;
  bankMaskedSnapshot: string | null;
  hasPayslipPdf: boolean;
};

export const PAYROLL_STATUS_META: Record<
  HrPayrollRunStatus,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  draft: { label: 'Draft', variant: 'outline' },
  submitted: { label: 'Pending Approval', variant: 'secondary' },
  approved: { label: 'Approved', variant: 'default' },
  paid: { label: 'Paid', variant: 'default' },
  cancelled: { label: 'Cancelled', variant: 'destructive' },
};

export const ADVANCE_STATUS_META: Record<
  HrAdvanceStatus,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  pending: { label: 'Pending Approval', variant: 'secondary' },
  active: { label: 'Active', variant: 'default' },
  settled: { label: 'Settled', variant: 'outline' },
  rejected: { label: 'Rejected', variant: 'destructive' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
};

export function formatInrMoney(amount: string | number | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

// ---- Queries ----

export const hrStatutoryConfigQuery = () =>
  queryOptions({
    queryKey: ['hr', 'payroll', 'statutory-config'] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<HrStatutorySettingsResponse>>(
        '/hr/payroll/statutory-config',
        { signal },
      );
      return res.data.data;
    },
    staleTime: 30_000,
  });

export const hrSalaryStructuresQuery = (filters: {
  employeeId?: string;
  activeOnly?: boolean;
  search?: string;
} = {}) =>
  queryOptions({
    queryKey: ['hr', 'payroll', 'salary-structures', filters] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<
        ApiEnvelope<{
          items: HrSalaryStructureDto[];
          lastApprovedOrPaidMonthEnd: string | null;
        }>
      >('/hr/payroll/salary-structures', {
        params: {
          employeeId: filters.employeeId || undefined,
          activeOnly: filters.activeOnly !== undefined ? String(filters.activeOnly) : undefined,
          search: filters.search?.trim() || undefined,
        },
        signal,
      });
      return res.data.data;
    },
    staleTime: 20_000,
  });

export const hrAdvancesQuery = (filters: {
  status?: HrAdvanceStatus | '';
  employeeId?: string;
  search?: string;
} = {}) =>
  queryOptions({
    queryKey: ['hr', 'advances', 'list', filters] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ items: HrEmployeeAdvanceDto[] }>>(
        '/hr/advances',
        {
          params: {
            status: filters.status || undefined,
            employeeId: filters.employeeId || undefined,
            search: filters.search?.trim() || undefined,
          },
          signal,
        },
      );
      return res.data.data.items;
    },
    staleTime: 15_000,
  });

export const hrMyAdvancesQuery = () =>
  queryOptions({
    queryKey: ['hr', 'advances', 'me'] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<
        ApiEnvelope<{
          linkedEmployee: { id: string; employeeCode: string; fullName: string } | null;
          items: HrEmployeeAdvanceDto[];
        }>
      >('/hr/advances/me', { signal });
      return res.data.data;
    },
    staleTime: 15_000,
  });

export const hrAdvanceLedgerQuery = (advanceId: string | null) =>
  queryOptions({
    queryKey: ['hr', 'advances', 'ledger', advanceId] as const,
    enabled: Boolean(advanceId),
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<
        ApiEnvelope<{
          advance: HrEmployeeAdvanceDto;
          entries: HrAdvanceLedgerEntryDto[];
        }>
      >(`/hr/advances/${advanceId}/ledger`, { signal });
      return res.data.data;
    },
  });

export const hrPayrollRunsQuery = (filters: { year?: number; status?: HrPayrollRunStatus | '' } = {}) =>
  queryOptions({
    queryKey: ['hr', 'payroll', 'runs', filters] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ items: HrPayrollRunSummaryDto[] }>>(
        '/hr/payroll/runs',
        {
          params: {
            year: filters.year || undefined,
            status: filters.status || undefined,
          },
          signal,
        },
      );
      return res.data.data.items;
    },
    staleTime: 15_000,
  });

export const hrPayrollRunDetailQuery = (runId: string | undefined) =>
  queryOptions({
    queryKey: ['hr', 'payroll', 'run', runId] as const,
    enabled: Boolean(runId),
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<HrPayrollRunDetailDto>>(
        `/hr/payroll/runs/${runId}`,
        { signal },
      );
      return res.data.data;
    },
    staleTime: 10_000,
  });

export const hrMyPayslipsQuery = (year?: number) =>
  queryOptions({
    queryKey: ['hr', 'payroll', 'me', 'payslips', year ?? 'all'] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<
        ApiEnvelope<{
          linkedEmployee: { id: string; employeeCode: string; fullName: string } | null;
          items: HrMyPayslipDto[];
        }>
      >('/hr/payroll/me/payslips', {
        params: { year: year || undefined },
        signal,
      });
      return res.data.data;
    },
    staleTime: 15_000,
  });

// ---- Mutations & Downloads ----

export async function updateStatutoryConfig(
  payload: Omit<HrStatutoryConfigDto, 'id' | 'companyId' | 'rowVersion' | 'updatedAt'> & {
    expectedVersion: number;
  },
) {
  const res = await apiClient.put<ApiEnvelope<{ config: HrStatutoryConfigDto }>>(
    '/hr/payroll/statutory-config',
    payload,
  );
  return res.data.data.config;
}

export async function updatePtSlabs(
  slabs: Array<{ minGross: string; maxGross: string | null; monthlyTax: string; isActive: boolean }>,
) {
  const res = await apiClient.put<ApiEnvelope<{ ptSlabs: HrPtSlabDto[] }>>(
    '/hr/payroll/pt-slabs',
    { slabs },
  );
  return res.data.data.ptSlabs;
}

export async function createSalaryStructure(payload: {
  employeeId: string;
  effectiveFrom: string;
  basicSalary: string;
  dearnessAllowance: string;
  hra: string;
  conveyanceAllowance: string;
  specialAllowance: string;
  otherFixedAllowance: string;
  pfApplicable: boolean;
  pfCappedAtCeiling: boolean;
  epsEligible: boolean;
  esicApplicable: boolean;
  isDisabledEmployee: boolean;
  ptApplicable: boolean;
  defaultPayoutMode: HrSalaryPayoutMode;
  notes?: string | null;
}) {
  const res = await apiClient.post<ApiEnvelope<{ salaryStructure: HrSalaryStructureDto }>>(
    '/hr/payroll/salary-structures',
    payload,
  );
  return res.data.data.salaryStructure;
}

export async function updateSalaryStructure(
  id: string,
  payload: Partial<Parameters<typeof createSalaryStructure>[0]> & { expectedVersion: number },
) {
  const res = await apiClient.patch<ApiEnvelope<{ salaryStructure: HrSalaryStructureDto }>>(
    `/hr/payroll/salary-structures/${id}`,
    payload,
  );
  return res.data.data.salaryStructure;
}

export async function deactivateSalaryStructure(
  id: string,
  payload: { expectedVersion: number; reason?: string },
) {
  const res = await apiClient.post<ApiEnvelope<{ salaryStructure: HrSalaryStructureDto }>>(
    `/hr/payroll/salary-structures/${id}/deactivate`,
    payload,
  );
  return res.data.data.salaryStructure;
}

export async function createAdvance(payload: {
  employeeId: string;
  principalAmount: string;
  monthlyEmiAmount: string;
  recoveryStartMonth: string;
  reason: string;
}) {
  const res = await apiClient.post<ApiEnvelope<{ advance: HrEmployeeAdvanceDto }>>(
    '/hr/advances',
    payload,
  );
  return res.data.data.advance;
}

export async function decideAdvance(
  id: string,
  payload: {
    decision: 'approved' | 'rejected';
    disbursedAt?: string;
    decisionReason?: string;
    expectedVersion: number;
  },
) {
  const res = await apiClient.post<ApiEnvelope<{ advance: HrEmployeeAdvanceDto }>>(
    `/hr/advances/${id}/decide`,
    payload,
  );
  return res.data.data.advance;
}

export async function cancelAdvance(
  id: string,
  payload: { reason?: string; expectedVersion: number },
) {
  const res = await apiClient.post<ApiEnvelope<{ advance: HrEmployeeAdvanceDto }>>(
    `/hr/advances/${id}/cancel`,
    payload,
  );
  return res.data.data.advance;
}

export async function repayAdvance(
  id: string,
  payload: { amount: string; reason: string; expectedVersion: number },
) {
  const res = await apiClient.post<ApiEnvelope<{ advance: HrEmployeeAdvanceDto }>>(
    `/hr/advances/${id}/repay`,
    payload,
  );
  return res.data.data.advance;
}

export async function waiveAdvance(
  id: string,
  payload: { amount?: string; reason: string; expectedVersion: number },
) {
  const res = await apiClient.post<ApiEnvelope<{ advance: HrEmployeeAdvanceDto }>>(
    `/hr/advances/${id}/waive`,
    payload,
  );
  return res.data.data.advance;
}

export async function generatePayrollRun(payload: {
  year: number;
  month: number;
  runType?: HrPayrollRunType;
}) {
  const res = await apiClient.post<ApiEnvelope<HrPayrollRunDetailDto>>(
    '/hr/payroll/runs/generate',
    payload,
  );
  return res.data.data;
}

export async function recalculatePayrollRun(runId: string, expectedVersion?: number) {
  const res = await apiClient.post<ApiEnvelope<HrPayrollRunDetailDto>>(
    `/hr/payroll/runs/${runId}/recalculate`,
    { expectedVersion },
  );
  return res.data.data;
}

export async function updatePayrollLine(
  runId: string,
  lineId: string,
  payload: {
    tdsAmount?: string;
    payoutMode?: HrPayrollLinePayoutMode;
    holdReason?: string | null;
    advanceSkipReasons?: Record<string, string>;
    expectedVersion: number;
  },
) {
  const res = await apiClient.patch<ApiEnvelope<HrPayrollRunDetailDto>>(
    `/hr/payroll/runs/${runId}/lines/${lineId}`,
    payload,
  );
  return res.data.data;
}

export async function addPayrollAdjustment(
  runId: string,
  lineId: string,
  payload: {
    adjustmentType: HrPayrollAdjustmentType;
    direction: 'earning' | 'deduction';
    isEsicTaxable: boolean;
    amount: string;
    description: string;
  },
) {
  const res = await apiClient.post<ApiEnvelope<HrPayrollRunDetailDto>>(
    `/hr/payroll/runs/${runId}/lines/${lineId}/adjustments`,
    payload,
  );
  return res.data.data;
}

export async function deletePayrollAdjustment(runId: string, lineId: string, adjId: string) {
  const res = await apiClient.delete<ApiEnvelope<HrPayrollRunDetailDto>>(
    `/hr/payroll/runs/${runId}/lines/${lineId}/adjustments/${adjId}`,
  );
  return res.data.data;
}

export async function submitPayrollRun(runId: string, expectedVersion: number) {
  const res = await apiClient.post<ApiEnvelope<HrPayrollRunDetailDto>>(
    `/hr/payroll/runs/${runId}/submit`,
    { expectedVersion },
  );
  return res.data.data;
}

export async function decidePayrollRun(
  runId: string,
  payload: { decision: 'approved' | 'rejected'; reason?: string; expectedVersion: number },
) {
  const res = await apiClient.post<ApiEnvelope<HrPayrollRunDetailDto>>(
    `/hr/payroll/runs/${runId}/decide`,
    payload,
  );
  return res.data.data;
}

export async function cancelPayrollRun(
  runId: string,
  payload: { reason: string; expectedVersion: number },
) {
  const res = await apiClient.post<ApiEnvelope<HrPayrollRunDetailDto>>(
    `/hr/payroll/runs/${runId}/cancel`,
    payload,
  );
  return res.data.data;
}

export async function markPayrollPaid(
  runId: string,
  payload: { paymentDate: string; paymentReference?: string; expectedVersion: number },
) {
  const res = await apiClient.post<ApiEnvelope<HrPayrollRunDetailDto>>(
    `/hr/payroll/runs/${runId}/mark-paid`,
    payload,
  );
  return res.data.data;
}

function triggerFileDownload(blob: Blob, fallbackName: string, disposition?: string) {
  let fileName = fallbackName;
  if (disposition) {
    const match = /filename="([^"]+)"/.exec(disposition);
    if (match?.[1]) fileName = match[1];
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function downloadNeftPayoutFile(runId: string, format: 'xlsx' | 'csv' = 'xlsx') {
  const res = await apiClient.get<Blob>(`/hr/payroll/runs/${runId}/export/neft`, {
    params: { format },
    responseType: 'blob',
  });
  triggerFileDownload(
    res.data,
    `payroll-neft.${format}`,
    res.headers['content-disposition'] as string | undefined,
  );
  return {
    exportedCount: Number(res.headers['x-exported-count'] ?? 0),
    skippedUnverifiedCount: Number(res.headers['x-skipped-unverified-count'] ?? 0),
    skippedChangedAfterApprovalCount: Number(
      res.headers['x-skipped-changed-after-approval-count'] ?? 0,
    ),
    skippedHoldOrCashCount: Number(res.headers['x-skipped-hold-cash-count'] ?? 0),
  };
}

export async function downloadTallyPayrollFile(
  runId: string,
  format: 'tally_xml' | 'xlsx' | 'csv' = 'tally_xml',
) {
  const res = await apiClient.post<Blob>(
    `/hr/payroll/runs/${runId}/export/tally`,
    { format },
    { params: { format }, responseType: 'blob' },
  );
  const ext = format === 'tally_xml' ? 'xml' : format;
  triggerFileDownload(
    res.data,
    `payroll-tally.${ext}`,
    res.headers['content-disposition'] as string | undefined,
  );
  return {
    exportNumber: (res.headers['x-export-number'] as string | undefined) ?? 'EXP-TALLY',
  };
}

export function myPayslipDownloadUrl(lineId: string, inline = true): string {
  const base = apiClient.defaults.baseURL ?? '/api/v1';
  return `${base}/hr/payroll/me/payslips/${lineId}/download${inline ? '?inline=1' : ''}`;
}

export function runPayslipDownloadUrl(runId: string, lineId: string, inline = true): string {
  const base = apiClient.defaults.baseURL ?? '/api/v1';
  return `${base}/hr/payroll/runs/${runId}/lines/${lineId}/payslip${inline ? '?inline=1' : ''}`;
}
