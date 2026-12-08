import { describe, expect, it, vi } from 'vitest';
import { hashJobName, withJobLock } from './jobLock.js';

function fakePool(lockResult: boolean) {
  const query = vi.fn(async (text: string) =>
    text.includes('pg_try_advisory_lock') ? { rows: [{ locked: lockResult }] } : { rows: [] },
  );
  const release = vi.fn();
  return { pool: { connect: vi.fn(async () => ({ query, release })) } as never, query, release };
}

describe('withJobLock', () => {
  it('runs the work and unlocks when the lock is acquired', async () => {
    const { pool, query, release } = fakePool(true);
    const work = vi.fn(async () => 42);
    await expect(withJobLock(pool, 'job-a', work)).resolves.toEqual({ ran: true, value: 42 });
    expect(query.mock.calls.map((c) => c[0]).some((t) => String(t).includes('pg_advisory_unlock'))).toBe(true);
    expect(release).toHaveBeenCalledWith(undefined);
  });
  it('skips the work when another worker holds the lock', async () => {
    const { pool, release } = fakePool(false);
    const work = vi.fn(async () => 1);
    await expect(withJobLock(pool, 'job-a', work)).resolves.toEqual({ ran: false });
    expect(work).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
  });
  it('still unlocks when the work throws', async () => {
    const { pool, query } = fakePool(true);
    await expect(withJobLock(pool, 'job-a', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(query.mock.calls.some((c) => String(c[0]).includes('pg_advisory_unlock'))).toBe(true);
  });
  it('hashes names to stable, distinct int32 keys', () => {
    expect(hashJobName('a')).toBe(hashJobName('a'));
    expect(hashJobName('approval-escalations')).not.toBe(hashJobName('amc-daily-alerts'));
    expect(Number.isInteger(hashJobName('x'))).toBe(true);
  });
});
