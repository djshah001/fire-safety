import { queryOptions } from '@tanstack/react-query';
import { apiClient, type ApiEnvelope } from '@/api/client';

export type HrAttendanceDirection = 'auto' | 'in' | 'out';
export type HrAttendanceSource = 'biometric_import' | 'mobile_field' | 'manual_hr' | 'regularization';
export type HrDailyAttendanceStatus =
  | 'present'
  | 'half_day'
  | 'absent'
  | 'in_progress'
  | 'on_leave'
  | 'holiday'
  | 'week_off'
  | 'on_duty'
  | 'missed_punch';

export type HrRegularizationType = 'missed_punch' | 'on_duty' | 'status_correction';
export type HrRegularizationRequestedStatus = 'present' | 'half_day' | 'on_duty';
export type HrRegularizationStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export const ATTENDANCE_STATUS_META: Record<
  HrDailyAttendanceStatus,
  {
    code: string;
    label: string;
    badgeClass: string;
    cellClass: string;
  }
> = {
  present: {
    code: 'P',
    label: 'Present',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    cellClass: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/25',
  },
  half_day: {
    code: 'HD',
    label: 'Half Day',
    badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
    cellClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-200 hover:bg-amber-500/25',
  },
  absent: {
    code: 'A',
    label: 'Absent',
    badgeClass: 'bg-destructive/15 text-destructive border-destructive/30',
    cellClass: 'bg-destructive/15 text-destructive hover:bg-destructive/25',
  },
  in_progress: {
    code: 'IP',
    label: 'In Progress',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    cellClass: 'bg-sky-500/15 text-sky-800 dark:text-sky-200 hover:bg-sky-500/25',
  },
  on_leave: {
    code: 'L',
    label: 'On Leave',
    badgeClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
    cellClass: 'bg-violet-500/15 text-violet-800 dark:text-violet-200 hover:bg-violet-500/25',
  },
  holiday: {
    code: 'H',
    label: 'Holiday',
    badgeClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
    cellClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 hover:bg-slate-500/25',
  },
  week_off: {
    code: 'WO',
    label: 'Week Off',
    badgeClass: 'bg-muted text-muted-foreground border-border',
    cellClass: 'bg-muted/60 text-muted-foreground hover:bg-muted',
  },
  on_duty: {
    code: 'OD',
    label: 'On Duty',
    badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
    cellClass: 'bg-teal-500/15 text-teal-800 dark:text-teal-200 hover:bg-teal-500/25',
  },
  missed_punch: {
    code: 'MP',
    label: 'Missed Punch',
    badgeClass: 'bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-500/30',
    cellClass: 'bg-orange-500/15 text-orange-800 dark:text-orange-200 hover:bg-orange-500/25',
  },
};

export type AttendancePunchDto = {
  id: string;
  employeeId: string;
  punchedAt: string;
  attendanceDate: string;
  isDebounced: boolean;
  direction: HrAttendanceDirection;
  source: HrAttendanceSource;
  deviceLabel: string | null;
  projectId: string | null;
  amcVisitId: string | null;
  latitude: number | null;
  longitude: number | null;
  locationAccuracyMeters: number | null;
  hasPhoto: boolean;
  regularizationId: string | null;
  notes: string | null;
  createdAt: string;
};

export type DailyAttendanceDto = {
  id: string | null;
  employeeId: string;
  attendanceDate: string;
  shiftId: string | null;
  status: HrDailyAttendanceStatus;
  firstInAt: string | null;
  lastOutAt: string | null;
  grossMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  earlyExitMinutes: number;
  overtimeMinutes: number;
  punchCount: number;
  isLate: boolean;
  workedOnHoliday: boolean;
  workedOnWeekOff: boolean;
  approvedRegularizationId: string | null;
  leaveDayFraction?: string;
  paidLeaveFraction?: string;
  unpaidLeaveFraction?: string;
  isManualOverride: boolean;
  overrideReason: string | null;
  overriddenByUserId: string | null;
  overriddenByName: string | null;
  overriddenAt: string | null;
  rowVersion: number;
};

export type AttendanceMonthLockDto = {
  year: number;
  month: number;
  status: 'open' | 'locked';
  lockedByUserId: string | null;
  lockedByName: string | null;
  lockedAt: string | null;
  unlockedByUserId: string | null;
  unlockedAt: string | null;
  unlockReason: string | null;
  rowVersion: number;
};

export type MonthlySummaryDto = {
  presentDays: number;
  halfDays: number;
  absentDays: number;
  inProgressDays: number;
  missedPunchDays: number;
  onLeaveDays: number;
  onDutyDays: number;
  holidayDays: number;
  weekOffDays: number;
  lateCount: number;
  workedOnHolidayDays: number;
  workedOnWeekOffDays: number;
  totalWorkedMinutes: number;
  totalOvertimeMinutes: number;
  lateMarkPenaltyDays: number;
};

export type MeTodayResponse = {
  linkedEmployee: {
    id: string;
    employeeCode: string;
    fullName: string;
    employmentType: string;
    employmentStatus: string;
    joiningDate: string;
    exitDate: string | null;
  } | null;
  todayIst: string;
  shift: {
    id: string | null;
    code: string;
    name: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
    graceMinutes: number;
    breakMinutes: number;
  } | null;
  monthLock: AttendanceMonthLockDto | null;
  dailyAttendance: DailyAttendanceDto | null;
  punches: AttendancePunchDto[];
};

export type MeMonthlyResponse = {
  linkedEmployee: {
    id: string;
    employeeCode: string;
    fullName: string;
    employmentType: string;
    employmentStatus: string;
  } | null;
  period: { year: number; month: number; yearMonth: string; daysInMonth: number };
  todayIst: string;
  monthLock: AttendanceMonthLockDto;
  days: Array<
    Omit<DailyAttendanceDto, 'id' | 'employeeId' | 'shiftId' | 'overrideReason' | 'overriddenByUserId' | 'overriddenByName' | 'overriddenAt' | 'rowVersion'> & {
      status: HrDailyAttendanceStatus | null;
    }
  >;
  summary: MonthlySummaryDto;
};

export type MusterResponse = {
  period: {
    year: number;
    month: number;
    yearMonth: string;
    daysInMonth: number;
    dates: string[];
  };
  todayIst: string;
  monthLock: AttendanceMonthLockDto;
  pendingRegularizationsCount: number;
  employees: Array<{
    employee: {
      id: string;
      userId: string | null;
      employeeCode: string;
      biometricUserId: string | null;
      fullName: string;
      employmentType: string;
      employmentStatus: string;
      branchName: string | null;
      departmentName: string | null;
      designationName: string | null;
      shiftCode: string;
      shiftName: string;
    };
    days: Record<
      string,
      {
        status: HrDailyAttendanceStatus | null;
        workedMinutes: number;
        lateMinutes: number;
        isLate: boolean;
        workedOnHoliday: boolean;
        workedOnWeekOff: boolean;
        leaveDayFraction?: string;
        paidLeaveFraction?: string;
        unpaidLeaveFraction?: string;
        isManualOverride: boolean;
        punchCount: number;
      }
    >;
    summary: MonthlySummaryDto;
  }>;
};

export type EmployeeDayDetailResponse = {
  employee: {
    id: string;
    userId: string | null;
    employeeCode: string;
    fullName: string;
    departmentName: string | null;
    designationName: string | null;
    branchName: string | null;
    joiningDate: string;
    exitDate: string | null;
  };
  attendanceDate: string;
  shift: {
    id: string | null;
    code: string;
    name: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
    graceMinutes: number;
    breakMinutes: number;
  };
  monthLock: AttendanceMonthLockDto;
  dailyAttendance: DailyAttendanceDto;
  punches: AttendancePunchDto[];
  regularizations: Array<{
    id: string;
    requestNumber: string;
    requestType: HrRegularizationType;
    requestedStatus: HrRegularizationRequestedStatus | null;
    requestedInAt: string | null;
    requestedOutAt: string | null;
    reason: string;
    status: HrRegularizationStatus;
    decisionReason: string | null;
    createdAt: string;
    decidedAt: string | null;
  }>;
};

export type AttendanceRegularizationDto = {
  id: string;
  companyId: string;
  requestNumber: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeUserId: string | null;
  attendanceDate: string;
  requestType: HrRegularizationType;
  requestedInAt: string | null;
  requestedOutAt: string | null;
  requestedStatus: HrRegularizationRequestedStatus | null;
  reason: string;
  status: HrRegularizationStatus;
  requestedByUserId: string;
  requestedByName: string | null;
  decidedByUserId: string | null;
  decidedByName: string | null;
  decisionReason: string | null;
  decidedAt: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
};

export const hrAttendanceMeTodayQuery = () =>
  queryOptions({
    queryKey: ['hr', 'attendance', 'me', 'today'] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<MeTodayResponse>>(
        '/hr/attendance/me/today',
        { signal },
      );
      return response.data.data;
    },
  });

export const hrAttendanceMeMonthlyQuery = (year: number, month: number) =>
  queryOptions({
    queryKey: ['hr', 'attendance', 'me', 'monthly', { year, month }] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<MeMonthlyResponse>>(
        '/hr/attendance/me/monthly',
        { params: { year, month }, signal },
      );
      return response.data.data;
    },
  });

export const hrAttendanceMusterQuery = (params: {
  year: number;
  month: number;
  branchId?: string;
  departmentId?: string;
  search?: string;
  scope?: 'all' | 'team';
}) =>
  queryOptions({
    queryKey: ['hr', 'attendance', 'muster', params] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<MusterResponse>>(
        '/hr/attendance/muster',
        { params, signal },
      );
      return response.data.data;
    },
  });

export const hrAttendanceDayDetailQuery = (employeeId: string, date: string, enabled = true) =>
  queryOptions({
    queryKey: ['hr', 'attendance', 'day-detail', employeeId, date] as const,
    enabled: Boolean(employeeId && date) && enabled,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<EmployeeDayDetailResponse>>(
        `/hr/attendance/employees/${employeeId}/day/${date}`,
        { signal },
      );
      return response.data.data;
    },
  });

export const hrAttendanceMonthLocksQuery = (year: number) =>
  queryOptions({
    queryKey: ['hr', 'attendance', 'month-locks', year] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ApiEnvelope<{ items: AttendanceMonthLockDto[] }>>(
        '/hr/attendance/month-locks',
        { params: { year }, signal },
      );
      return response.data.data.items;
    },
  });

export const hrAttendanceRegularizationsQuery = (params: {
  status: HrRegularizationStatus | 'all';
  scope: 'me' | 'team' | 'all';
  year?: number;
  month?: number;
  limit?: number;
  offset?: number;
}) =>
  queryOptions({
    queryKey: ['hr', 'attendance', 'regularizations', params] as const,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<
        ApiEnvelope<{ items: AttendanceRegularizationDto[]; total: number }>
      >('/hr/attendance/regularizations', { params, signal });
      return response.data.data;
    },
  });

export function hrAttendancePunchPhotoUrl(punchId: string, inline = true): string {
  return `/api/v1/hr/attendance/punches/${punchId}/photo?inline=${inline ? '1' : '0'}`;
}

export async function submitFieldPunchJson(
  payload: {
    direction: HrAttendanceDirection;
    projectId?: string;
    amcVisitId?: string;
    latitude?: number;
    longitude?: number;
    locationAccuracyMeters?: number;
    notes?: string;
  },
  idempotencyKey: string,
) {
  const response = await apiClient.post<
    ApiEnvelope<{ punch: AttendancePunchDto; dailyAttendance: DailyAttendanceDto }>
  >('/hr/attendance/field-punch', payload, {
    headers: { 'Idempotency-Key': idempotencyKey },
  });
  return response.data.data;
}

export async function recordManualPunch(payload: {
  employeeId: string;
  punchedAt: string;
  direction: HrAttendanceDirection;
  deviceLabel?: string;
  notes?: string;
}) {
  const response = await apiClient.post<
    ApiEnvelope<{ punch: AttendancePunchDto; dailyAttendance: DailyAttendanceDto }>
  >('/hr/attendance/punches/manual', payload);
  return response.data.data;
}

export async function overrideAttendanceDay(
  employeeId: string,
  date: string,
  payload: {
    status: HrDailyAttendanceStatus;
    overrideReason: string;
    expectedVersion: number;
  },
) {
  const response = await apiClient.put<ApiEnvelope<{ dailyAttendance: DailyAttendanceDto }>>(
    `/hr/attendance/employees/${employeeId}/day/${date}/override`,
    payload,
  );
  return response.data.data.dailyAttendance;
}

export async function recalculateAttendanceMonth(payload: {
  year: number;
  month: number;
  employeeId?: string;
  forceOverwriteManual?: boolean;
}) {
  const response = await apiClient.post<
    ApiEnvelope<{
      year: number;
      month: number;
      employeesProcessed: number;
      daysUpserted: number;
      punchesUpdated: number;
    }>
  >('/hr/attendance/recalculate', payload);
  return response.data.data;
}

export async function lockAttendanceMonth(year: number, month: number) {
  const response = await apiClient.post<ApiEnvelope<{ lock: AttendanceMonthLockDto }>>(
    '/hr/attendance/month-locks/lock',
    { year, month },
  );
  return response.data.data.lock;
}

export async function unlockAttendanceMonth(year: number, month: number, reason: string) {
  const response = await apiClient.post<ApiEnvelope<{ lock: AttendanceMonthLockDto }>>(
    '/hr/attendance/month-locks/unlock',
    { year, month, reason },
  );
  return response.data.data.lock;
}

export async function createAttendanceRegularization(payload: {
  employeeId?: string;
  attendanceDate: string;
  requestType: HrRegularizationType;
  requestedInAt?: string;
  requestedOutAt?: string;
  requestedStatus?: HrRegularizationRequestedStatus;
  reason: string;
}) {
  const response = await apiClient.post<ApiEnvelope<{ regularization: AttendanceRegularizationDto }>>(
    '/hr/attendance/regularizations',
    payload,
  );
  return response.data.data.regularization;
}

export async function decideAttendanceRegularization(
  id: string,
  payload: {
    decision: 'approve' | 'reject';
    decisionReason?: string;
    expectedVersion: number;
  },
) {
  const response = await apiClient.post<ApiEnvelope<{ regularization: AttendanceRegularizationDto }>>(
    `/hr/attendance/regularizations/${id}/decide`,
    payload,
  );
  return response.data.data.regularization;
}

export async function cancelAttendanceRegularization(id: string, expectedVersion: number) {
  const response = await apiClient.post<ApiEnvelope<{ regularization: AttendanceRegularizationDto }>>(
    `/hr/attendance/regularizations/${id}/cancel`,
    { expectedVersion },
  );
  return response.data.data.regularization;
}

export async function exportAttendanceMusterWorkbook(filters: {
  year: number;
  month: number;
  branchId?: string;
  departmentId?: string;
  search?: string;
  scope?: 'all' | 'team';
}): Promise<void> {
  const response = await apiClient.get<Blob>('/data-exchange/hr-attendance-muster/export', {
    params: filters,
    responseType: 'blob',
  });
  const blobUrl = URL.createObjectURL(response.data);
  try {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `hr-attendance-muster-${filters.year}-${String(filters.month).padStart(2, '0')}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export function formatMinutesHm(minutes: number): string {
  if (!minutes || minutes <= 0) return '0h 00m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}
