import { closeDatabase, pool } from '../infrastructure/database/db.js';
import { backfillPumpVariants } from '../modules/masters/pumpVariantBackfill.js';

async function main() {
  const companyId = process.env.SEED_COMPANY_ID?.trim() || undefined;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const report = await backfillPumpVariants(client, {
      companyId,
      log: (msg) => console.warn(msg),
    });
    await client.query('COMMIT');
    console.log(JSON.stringify({ status: 'ok', ...report }, null, 2));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await closeDatabase();
  }
}

main().catch((error) => {
  console.error('[backfill:pumps] failed:', error);
  process.exit(1);
});
