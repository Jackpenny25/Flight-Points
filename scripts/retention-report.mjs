import { pool } from '../server/db.ts';

// Return counts only. No names, ticket details or attachment paths leave PostgreSQL.
try {
  const db = await pool.connect();
  try {
    await db.query('BEGIN READ ONLY');
    await db.query("SET LOCAL statement_timeout = '10s'");
    const result = await db.query(
      "SELECT date_trunc('year', created_at)::date AS created_year, status, " +
      "COUNT(*)::int AS tickets, COUNT(NULLIF(evidence_url, ''))::int AS attachments " +
      "FROM tickets GROUP BY 1, 2 ORDER BY 1, 2");
    console.table(result.rows);
    console.log('Read only. No records or attachments changed.');
  } finally {
    await db.query('ROLLBACK');
    db.release();
  }
} catch {
  console.error('Could not read ticket totals. Check database connectivity and schema.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
