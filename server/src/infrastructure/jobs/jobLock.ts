import type { Pool } from 'pg';

/**
 * Cluster-wide single-runner lock for timer-driven jobs (escalations, AMC alerts, cleanup, NOC scan).
 * Uses a session-level Postgres advisory lock on a dedicated connection, so two workers (for example
 * during a PM2 reload) can never run the same job at the same time. Lock is released on completion,
 * and automatically if the process dies (the connection closes).
 */
const NAMESPACE = 0x46535746; // 'FSWF', fits a signed int32

/** FNV-1a, folded to a signed int32 (advisory locks take two int4 keys). */
export function hashJobName(name: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < name.length; index++) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash | 0;
}

export type JobLockResult<T> = { ran: true; value: T } | { ran: false };

export async function withJobLock<T>(
  pool: Pick<Pool, 'connect'>,
  jobName: string,
  work: () => Promise<T>,
): Promise<JobLockResult<T>> {
  const client = await pool.connect();
  const key = hashJobName(jobName);
  let locked = false;
  let unlockFailed = false;
  try {
    const result = await client.query<{ locked: boolean }>(
      'select pg_try_advisory_lock($1::int, $2::int) as locked',
      [NAMESPACE, key],
    );
    locked = result.rows[0]?.locked === true;
    if (!locked) return { ran: false };
    return { ran: true, value: await work() };
  } finally {
    if (locked) {
      try {
        await client.query('select pg_advisory_unlock($1::int, $2::int)', [NAMESPACE, key]);
      } catch {
        unlockFailed = true;
      }
    }
    // Destroying the connection releases any lock that failed to unlock.
    client.release(unlockFailed ? true : undefined);
  }
}
