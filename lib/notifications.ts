import type { PoolClient } from "pg";
import { pool, q } from "./db";
import { sendMessage } from "./integrations/notify";
import { ProviderError } from "./integrations/util";

export const MAX_ATTEMPTS = 4;

type Db = Pick<PoolClient, "query">;

/** Outbox insert; the idempotency key makes repeated triggers harmless. */
export async function enqueue(db: Db, n: { shipmentId: number | null; channel: "email" | "sms"; recipient: string; message: string; key: string }) {
  const r = await db.query(
    `INSERT INTO notifications (shipment_id, channel, recipient, message, idempotency_key)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
    [n.shipmentId, n.channel, n.recipient, n.message, n.key],
  );
  return r.rows[0]?.id as number | undefined;
}

export const backoffSeconds = (attempts: number) => 10 * 2 ** (attempts - 1);

/** Sends due messages. Rows are claimed with SKIP LOCKED so two workers never send the same one. */
export async function processDue(limit = 20) {
  const c = await pool.connect();
  const results: { id: number; status: string; error?: string }[] = [];
  try {
    await c.query("BEGIN");
    const { rows } = await c.query(
      `SELECT * FROM notifications WHERE status = 'queued' AND next_attempt_at <= now()
       ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    );
    for (const n of rows) {
      const attempts = n.attempts + 1;
      try {
        const r = await sendMessage({ channel: n.channel, recipient: n.recipient, message: n.message, idempotencyKey: n.idempotency_key });
        await c.query(`UPDATE notifications SET status = 'sent', attempts = $2, provider_ref = $3, sent_at = now(), last_error = NULL WHERE id = $1`, [n.id, attempts, r.providerRef]);
        results.push({ id: n.id, status: "sent" });
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError(500, "unexpected provider error", true);
        const dead = !err.retryable || attempts >= MAX_ATTEMPTS;
        await c.query(
          `UPDATE notifications SET status = $2, attempts = $3, last_error = $4, next_attempt_at = now() + make_interval(secs => $5) WHERE id = $1`,
          [n.id, dead ? "dead" : "queued", attempts, err.message, backoffSeconds(attempts)],
        );
        results.push({ id: n.id, status: dead ? "dead" : "retry_scheduled", error: err.message });
      }
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  return results;
}

/** Controlled recovery for dead messages: back to the queue with a fresh attempt budget. */
export async function requeue(id: number) {
  const rows = await q(`UPDATE notifications SET status = 'queued', attempts = 0, next_attempt_at = now() WHERE id = $1 AND status = 'dead' RETURNING id`, [id]);
  return rows.length > 0;
}
