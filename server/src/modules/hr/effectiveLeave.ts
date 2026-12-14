import { and, eq, inArray } from 'drizzle-orm';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import {
  hrEmployees,
  hrLeaveRequestDays,
  hrLeaveRequests,
  users,
} from '../../infrastructure/database/schema/index.js';
import { isUserOnLeaveOnDate } from '../platform/platform.businessDays.js';

export type ManualLeaveUserInput = {
  id: string;
  isOnLeave: boolean;
  leaveStartDate: string | null;
  leaveEndDate: string | null;
};

/**
 * Returns the Set of `userId`s considered unavailable / on full-day leave on `dateStr` (IST YYYY-MM-DD),
 * combining manual admin `users.isOnLeave` AND approved full-day HR-3 `hr_leave_request_days`.
 * Never writes back to `users.isOnLeave` (eliminates dual-writer race conditions).
 */
export async function getEffectiveLeaveUserIdSetOnDate(
  executor: DatabaseExecutor,
  companyId: string,
  userRows: readonly ManualLeaveUserInput[],
  dateStr: string,
): Promise<Set<string>> {
  const onLeaveIds = new Set<string>();
  const userIdsToQueryHr: string[] = [];

  for (const row of userRows) {
    if (isUserOnLeaveOnDate(row, dateStr)) {
      onLeaveIds.add(row.id);
    } else {
      userIdsToQueryHr.push(row.id);
    }
  }

  if (userIdsToQueryHr.length === 0 || typeof executor.select !== 'function') {
    return onLeaveIds;
  }

  const probe = executor.select({ userId: hrEmployees.userId }).from(hrLeaveRequestDays) as unknown as {
    innerJoin?: unknown;
  };
  if (typeof probe?.innerJoin !== 'function') {
    return onLeaveIds;
  }

  const hrRows = await executor
    .select({ userId: hrEmployees.userId })
    .from(hrLeaveRequestDays)
    .innerJoin(hrLeaveRequests, eq(hrLeaveRequests.id, hrLeaveRequestDays.leaveRequestId))
    .innerJoin(hrEmployees, eq(hrEmployees.id, hrLeaveRequestDays.employeeId))
    .where(
      and(
        eq(hrLeaveRequestDays.companyId, companyId),
        eq(hrLeaveRequestDays.leaveDate, dateStr),
        eq(hrLeaveRequestDays.isActive, true),
        eq(hrLeaveRequestDays.session, 'full'),
        eq(hrLeaveRequests.status, 'approved'),
        inArray(hrEmployees.userId, userIdsToQueryHr),
      ),
    );

  for (const row of hrRows) {
    if (row.userId) {
      onLeaveIds.add(row.userId);
    }
  }

  return onLeaveIds;
}

/**
 * Convenience query when the caller only has `userIds` (without pre-loaded `users` leave columns).
 */
export async function findEffectiveLeaveUserIdSetByIdsOnDate(
  executor: DatabaseExecutor,
  companyId: string,
  userIds: readonly string[],
  dateStr: string,
): Promise<Set<string>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return new Set();

  const userRows = await executor
    .select({
      id: users.id,
      isOnLeave: users.isOnLeave,
      leaveStartDate: users.leaveStartDate,
      leaveEndDate: users.leaveEndDate,
    })
    .from(users)
    .where(and(eq(users.companyId, companyId), inArray(users.id, uniqueIds)));

  return getEffectiveLeaveUserIdSetOnDate(executor, companyId, userRows, dateStr);
}
