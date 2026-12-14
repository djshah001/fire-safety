import { queryOptions } from '@tanstack/react-query';
import axios from 'axios';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type HrLeaveSession = 'full' | 'first_half' | 'second_half';
export type HrLeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'revoked';
export type HrLeaveLedgerEntryType =
  | 'opening'
  | 'annual_grant'
  | 'carry_forward'
  | 'request_deduct'
  | 'request_refund'
  | 'manual_adjustment';

export type HrLeaveTypeDto = {
  id: string;
  companyId: string;
  code: string;
  name: string;
  description: string | null;
  isPaid: boolean;
  annualQuotaDays: string;
  allowHalfDay: boolean;
  allowNegativeBalance: boolean;
  includeSandwichedOffDays: boolean;
  maxCarryForwardDays: string;
  maxConsecutiveDays: number | null;
  requiresDocumentAfterDays: string | null;
  isActive: boolean;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type HrLeaveBalanceDto = {
  id: string;
  companyId: string;
  employeeId: string;
  leaveTypeId: string;
  leaveYear: number;
  openingDays: string;
  accruedDays: string;
  carryForwardDays: string;
  adjustedDays: string;
  usedDays: string;
  pendingDays: string;
  postedBalance: string;
  availableDays: string;
  rowVersion: number;
  employeeCode?: string;
  employeeName?: string;
  departmentName?: string | null;
  branchName?: string | null;
  leaveTypeCode: string;
  leaveTypeName: string;
  isPaid: boolean;
  allowHalfDay?: boolean;
  allowNegativeBalance: boolean;
  includeSandwichedOffDays?: boolean;
};

export type HrMyLeaveBalancesResponse = {
  linkedEmployee: {
    id: string;
    employeeCode: string;
    fullName: string;
    joiningDate: string;
    employmentStatus: string;
  } | null;
  year: number;
  leaveTypes: HrLeaveTypeDto[];
  balances: HrLeaveBalanceDto[];
};

export type HrLeaveLedgerEntryDto = {
  id: string;
  balanceId: string;
  entryType: HrLeaveLedgerEntryType;
  daysDelta: string;
  balanceAfter: string;
  leaveRequestId: string | null;
  reason: string;
  createdByUserId: string | null;
  createdByName: string | null;
  createdAt: string;
};

export type HrLeavePreviewDayDto = {
  leaveDate: string;
  session: HrLeaveSession;
  dayFraction: string;
  isSandwiched: boolean;
  isPaid: boolean;
};

export type HrLeavePreviewResponse = {
  leaveYear: number;
  totalDays: string;
  sandwichedDays: string;
  workingDaysCount: number;
  documentRequired: boolean;
  days: HrLeavePreviewDayDto[];
  balanceInitialized: boolean;
  currentAvailable: string;
  balanceAfter: string;
  sufficientBalance: boolean;
  overlapWarnings: string[];
  punchWarnings: string[];
  overrideWarnings: string[];
};

export type HrLeaveRequestDto = {
  id: string;
  companyId: string;
  requestNumber: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUserId: string | null;
  departmentName: string | null;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  isPaid: boolean;
  leaveYear: number;
  startDate: string;
  endDate: string;
  startSession: HrLeaveSession;
  endSession: HrLeaveSession;
  totalDays: string;
  sandwichedDays: string;
  status: HrLeaveRequestStatus;
  coveringUserId: string | null;
  coveringUserName: string | null;
  hasAttachment: boolean;
  attachmentOriginalName: string | null;
  attachmentMimeType: string | null;
  attachmentSizeBytes: number | null;
  requiresDocument: boolean;
  reason?: string;
  requestedByUserId: string;
  requestedByName: string | null;
  decidedByUserId: string | null;
  decidedByName: string | null;
  decisionReason: string | null;
  decidedAt: string | null;
  revokedByUserId: string | null;
  revokedByName: string | null;
  revokeReason: string | null;
  revokedAt: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type HrLeaveCalendarItemDto = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  branchName: string | null;
  leaveDate: string;
  session: HrLeaveSession;
  dayFraction: string;
  status: HrLeaveRequestStatus;
  label: string;
  leaveTypeCode: string | null;
};

export type LeaveHandoverConflictDetails = {
  counts: {
    leads: number;
    reminders: number;
    designHeadJobs: number;
    designEngineerJobs: number;
    boqReviews: number;
    amcContractsManaged: number;
    amcContractsDefaultTech: number;
    amcVisits: number;
    amcTickets: number;
  };
  workload: {
    leads: Array<{ id: string; leadNumber: string; inquiryName: string; stage: string }>;
    reminders: Array<{ id: string; title: string; dueAt: string }>;
    designHeadJobs: Array<{ id: string; title: string; leadNumber: string }>;
    designEngineerJobs: Array<{ id: string; title: string; leadNumber: string }>;
    boqReviews: Array<{ id: string; revisionNumber: number; title: string }>;
    amcContractsManaged: Array<{ id: string; contractNumber: string }>;
    amcContractsDefaultTech: Array<{ id: string; contractNumber: string }>;
    amcVisits: Array<{ id: string; visitNumber: string }>;
    amcTickets: Array<{ id: string; ticketNumber: string }>;
  };
};

export type LeaveHandoverPayload = {
  coveringEmployeeId: string;
  leaveReason: string;
  reassignLeads?: boolean;
  reassignReminders?: boolean;
  reassignDesignHeadJobs?: boolean;
  reassignDesignEngineerJobs?: boolean;
  reassignBoqReviews?: boolean;
  reassignAmc?: boolean;
  leadIds?: string[];
  reminderIds?: string[];
  designHeadJobIds?: string[];
  designEngineerJobIds?: string[];
  boqReviewIds?: string[];
};

export const LEAVE_STATUS_META: Record<
  HrLeaveRequestStatus,
  { label: string; variant: 'secondary' | 'default' | 'destructive' | 'outline' }
> = {
  pending: { label: 'Pending', variant: 'secondary' },
  approved: { label: 'Approved', variant: 'default' },
  rejected: { label: 'Rejected', variant: 'destructive' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
  revoked: { label: 'Revoked', variant: 'destructive' },
};

export const LEDGER_ENTRY_LABELS: Record<HrLeaveLedgerEntryType, string> = {
  opening: 'Opening Balance',
  annual_grant: 'Annual Grant',
  carry_forward: 'Carry Forward',
  request_deduct: 'Leave Approved',
  request_refund: 'Leave Refund',
  manual_adjustment: 'Manual Adjustment',
};

export function extractLeaveConflictDetails<T = Record<string, unknown>>(error: unknown): T | null {
  if (!axios.isAxiosError(error)) return null;
  const payload = error.response?.data as { error?: { details?: T } } | undefined;
  return payload?.error?.details ?? null;
}

export function leaveRequestAttachmentUrl(requestId: string, inline = true): string {
  const base = apiClient.defaults.baseURL ?? '/api/v1';
  const suffix = inline ? '?inline=1' : '';
  return `${base}/hr/leaves/requests/${encodeURIComponent(requestId)}/attachment${suffix}`;
}

export const hrLeaveTypesQuery = (includeInactive = false) =>
  queryOptions({
    queryKey: ['hr', 'leaves', 'types', { includeInactive }] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ items: HrLeaveTypeDto[] }>>(
        '/hr/leaves/types',
        { params: { includeInactive: includeInactive ? 'true' : 'false' }, signal },
      );
      return res.data.data;
    },
    staleTime: 60_000,
  });

export const hrMyLeaveBalancesQuery = (year: number) =>
  queryOptions({
    queryKey: ['hr', 'leaves', 'balances', 'me', year] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<HrMyLeaveBalancesResponse>>(
        '/hr/leaves/balances/me',
        { params: { year }, signal },
      );
      return res.data.data;
    },
  });

export const hrLeaveBalancesQuery = (filters: {
  year: number;
  departmentId?: string;
  branchId?: string;
  search?: string;
  scope?: 'all' | 'team';
}) =>
  queryOptions({
    queryKey: ['hr', 'leaves', 'balances', 'list', filters] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ year: number; items: HrLeaveBalanceDto[] }>>(
        '/hr/leaves/balances',
        { params: filters, signal },
      );
      return res.data.data;
    },
  });

export const hrLeaveBalanceLedgerQuery = (balanceId: string | null) =>
  queryOptions({
    queryKey: ['hr', 'leaves', 'balances', 'ledger', balanceId ?? 'none'] as const,
    enabled: Boolean(balanceId),
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<
        ApiEnvelope<{
          balance: HrLeaveBalanceDto;
          items: HrLeaveLedgerEntryDto[];
        }>
      >(`/hr/leaves/balances/${balanceId}/ledger`, { signal });
      return res.data.data;
    },
  });

export const hrLeaveRequestsQuery = (filters: {
  status: HrLeaveRequestStatus | 'all';
  scope: 'me' | 'team' | 'all';
  year?: number;
  limit?: number;
  offset?: number;
}) =>
  queryOptions({
    queryKey: ['hr', 'leaves', 'requests', filters] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<ApiEnvelope<{ total: number; items: HrLeaveRequestDto[] }>>(
        '/hr/leaves/requests',
        { params: filters, signal },
      );
      return res.data.data;
    },
  });

export const hrLeaveCalendarQuery = (filters: {
  year: number;
  month: number;
  branchId?: string;
  departmentId?: string;
  scope?: 'team' | 'all';
}) =>
  queryOptions({
    queryKey: ['hr', 'leaves', 'calendar', filters] as const,
    queryFn: async ({ signal }) => {
      const res = await apiClient.get<
        ApiEnvelope<{ year: number; month: number; items: HrLeaveCalendarItemDto[] }>
      >('/hr/leaves/calendar', { params: filters, signal });
      return res.data.data;
    },
  });

export async function createLeaveType(body: {
  code: string;
  name: string;
  description?: string | null;
  isPaid: boolean;
  annualQuotaDays: string;
  allowHalfDay: boolean;
  allowNegativeBalance: boolean;
  includeSandwichedOffDays: boolean;
  maxCarryForwardDays: string;
  maxConsecutiveDays?: number | null;
  requiresDocumentAfterDays?: string | null;
}) {
  const res = await apiClient.post<ApiEnvelope<{ leaveType: HrLeaveTypeDto }>>(
    '/hr/leaves/types',
    body,
  );
  return res.data.data.leaveType;
}

export async function updateLeaveType(
  id: string,
  body: {
    code?: string;
    name?: string;
    description?: string | null;
    isPaid?: boolean;
    annualQuotaDays?: string;
    allowHalfDay?: boolean;
    allowNegativeBalance?: boolean;
    includeSandwichedOffDays?: boolean;
    maxCarryForwardDays?: string;
    maxConsecutiveDays?: number | null;
    requiresDocumentAfterDays?: string | null;
    expectedVersion: number;
  },
) {
  const res = await apiClient.patch<ApiEnvelope<{ leaveType: HrLeaveTypeDto }>>(
    `/hr/leaves/types/${id}`,
    body,
  );
  return res.data.data.leaveType;
}

export async function toggleLeaveTypeActive(id: string, expectedVersion: number) {
  const res = await apiClient.post<ApiEnvelope<{ leaveType: HrLeaveTypeDto }>>(
    `/hr/leaves/types/${id}/toggle-active`,
    { expectedVersion },
  );
  return res.data.data.leaveType;
}

export async function initializeLeaveYear(body: {
  leaveYear: number;
  proRataForMidYearJoiners: boolean;
}) {
  const res = await apiClient.post<
    ApiEnvelope<{
      leaveYear: number;
      employeesProcessed: number;
      balancesEnsured: number;
      ledgerEntriesWritten: number;
    }>
  >('/hr/leaves/balances/initialize-year', body);
  return res.data.data;
}

export async function carryForwardLeaveBalances(body: { fromYear: number; toYear: number }) {
  const res = await apiClient.post<
    ApiEnvelope<{
      fromYear: number;
      toYear: number;
      balancesProcessed: number;
      ledgerEntriesWritten: number;
    }>
  >('/hr/leaves/balances/carry-forward', body);
  return res.data.data;
}

export async function adjustLeaveBalance(body: {
  employeeId: string;
  leaveTypeId: string;
  leaveYear: number;
  daysDelta: string;
  reason: string;
}) {
  const res = await apiClient.post<ApiEnvelope<{ balance: HrLeaveBalanceDto }>>(
    '/hr/leaves/balances/adjust',
    body,
  );
  return res.data.data.balance;
}

export async function previewLeaveRequest(body: {
  employeeId?: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startSession: HrLeaveSession;
  endSession: HrLeaveSession;
}) {
  const res = await apiClient.post<ApiEnvelope<HrLeavePreviewResponse>>(
    '/hr/leaves/requests/preview',
    body,
  );
  return res.data.data;
}

export async function submitLeaveRequest(body: {
  employeeId?: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startSession: HrLeaveSession;
  endSession: HrLeaveSession;
  reason: string;
  coveringUserId?: string | null;
  file?: File | null;
}) {
  const form = new FormData();
  if (body.employeeId) form.append('employeeId', body.employeeId);
  form.append('leaveTypeId', body.leaveTypeId);
  form.append('startDate', body.startDate);
  form.append('endDate', body.endDate);
  form.append('startSession', body.startSession);
  form.append('endSession', body.endSession);
  form.append('reason', body.reason);
  if (body.coveringUserId) form.append('coveringUserId', body.coveringUserId);
  if (body.file) form.append('file', body.file);

  const res = await apiClient.post<ApiEnvelope<{ request: HrLeaveRequestDto }>>(
    '/hr/leaves/requests',
    form,
    {
      headers: { 'Content-Type': 'multipart/form-data' },
      params: body.employeeId ? { employeeId: body.employeeId } : undefined,
    },
  );
  return res.data.data.request;
}

export async function uploadLeaveRequestAttachment(requestId: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  const res = await apiClient.post<
    ApiEnvelope<{
      request: {
        id: string;
        requestNumber: string;
        hasAttachment: boolean;
        attachmentOriginalName: string | null;
        attachmentMimeType: string | null;
        attachmentSizeBytes: number | null;
        rowVersion: number;
      };
    }>
  >(`/hr/leaves/requests/${requestId}/attachment`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data.data.request;
}

export async function decideLeaveRequest(
  requestId: string,
  body: {
    decision: 'approved' | 'rejected';
    reason?: string;
    coveringUserId?: string | null;
    handover?: LeaveHandoverPayload;
    expectedVersion: number;
  },
) {
  const res = await apiClient.post<ApiEnvelope<{ request: HrLeaveRequestDto }>>(
    `/hr/leaves/requests/${requestId}/decide`,
    body,
  );
  return res.data.data.request;
}

export async function cancelLeaveRequest(requestId: string, expectedVersion: number) {
  const res = await apiClient.post<ApiEnvelope<{ request: HrLeaveRequestDto }>>(
    `/hr/leaves/requests/${requestId}/cancel`,
    { expectedVersion },
  );
  return res.data.data.request;
}

export async function revokeLeaveRequest(
  requestId: string,
  body: { revokeReason: string; expectedVersion: number },
) {
  const res = await apiClient.post<ApiEnvelope<{ request: HrLeaveRequestDto }>>(
    `/hr/leaves/requests/${requestId}/revoke`,
    body,
  );
  return res.data.data.request;
}
