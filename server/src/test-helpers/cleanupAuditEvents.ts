import type { Pool } from 'pg';

/**
 * Integration-test-only fixture teardown helper for `audit_events` in dedicated `*_test` databases.
 * Because `audit_events` is protected by an unconditional append-only PostgreSQL trigger
 * (`prevent_audit_events_mutation`), `DELETE` during test fixture reset temporarily disables only
 * the user-defined audit triggers inside an isolated transaction on `*_test` databases and
 * always re-enables them before returning.
 */
export async function cleanupTestAuditEvents(pool: Pool, companyId?: string): Promise<void> {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('cleanupTestAuditEvents may only run under NODE_ENV=test.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const dbCheck = await client.query<{ name: string }>('select current_database() as name');
    const dbName = dbCheck.rows[0]?.name ?? '';
    if (!dbName.endsWith('_test')) {
      throw new Error(`Refusing to clean audit_events on non-test database "${dbName}".`);
    }

    await client.query('ALTER TABLE audit_events DISABLE TRIGGER prevent_audit_events_update_delete');
    await client.query('ALTER TABLE audit_events DISABLE TRIGGER prevent_audit_events_truncate');
    try {
      if (companyId) {
        await client.query('delete from audit_events where company_id = $1', [companyId]);
      } else {
        await client.query('delete from audit_events');
      }
    } finally {
      await client.query('ALTER TABLE audit_events ENABLE TRIGGER prevent_audit_events_update_delete');
      await client.query('ALTER TABLE audit_events ENABLE TRIGGER prevent_audit_events_truncate');
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
