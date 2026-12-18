import net from "node:net";
import { Pool, type PoolClient, type QueryResultRow } from "pg";

net.setDefaultAutoSelectFamilyAttemptTimeout(2000);

const g = globalThis as unknown as { __pool?: Pool };

export const pool =
  g.__pool ??
  new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 15000 });
g.__pool = pool;

export async function q<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  const r = await pool.query<T>(text, params);
  return r.rows;
}

export async function q1<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
