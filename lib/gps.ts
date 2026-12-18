import { z } from "zod";
import type { User } from "./auth";
import { pool, q1 } from "./db";
import { recomputeRoute } from "./eta";
import { haversineKm } from "./geo";
import { badRequest, forbidden } from "./http";

export const eventSchema = z.object({
  eventId: z.string().min(1).max(80),
  vehicleId: z.string().min(1).max(20),
  lat: z.number(),
  lng: z.number(),
  speedKmh: z.number().min(0).optional(),
  recordedAt: z.string().datetime({ offset: true }),
});
export const batchSchema = z.object({ events: z.array(eventSchema).min(1).max(200) });
export type GpsEvent = z.infer<typeof eventSchema>;
export type Outcome = { eventId: string; outcome: "accepted" | "late" | "duplicate" | "rejected"; reason?: string };

export const LIMITS = { maxSpeedKmh: 160, futureSkewMs: 2 * 60_000, maxAgeMs: 24 * 3600_000 };

/** Checks that need no history. */
export function staticCheck(e: GpsEvent, now = Date.now()): string | null {
  if (!Number.isFinite(e.lat) || !Number.isFinite(e.lng) || Math.abs(e.lat) > 90 || Math.abs(e.lng) > 180) return "out_of_range";
  if (Math.abs(e.lat) < 0.01 && Math.abs(e.lng) < 0.01) return "null_island";
  const t = Date.parse(e.recordedAt);
  if (t > now + LIMITS.futureSkewMs) return "future_timestamp";
  if (t < now - LIMITS.maxAgeMs) return "too_old";
  if (e.speedKmh != null && e.speedKmh > 200) return "impossible_speed";
  return null;
}

/**
 * Ingests GPS events. Every event is kept in gps_events (except exact duplicates of an event id).
 * The latest position only moves forward in recorded time, so late or out-of-order events stay in history
 * without overwriting a newer position. Jumps implying more than 160 km/h from the previous point are rejected.
 */
export async function ingest(u: User | "system", raw: unknown) {
  const { events } = batchSchema.parse(raw);
  if (u !== "system") {
    if (u.role === "driver") {
      const r = await q1<{ vehicle_id: string }>("SELECT vehicle_id FROM routes WHERE driver_id = $1 AND status = 'active'", [u.driver_id]);
      if (!r || events.some((e) => e.vehicleId !== r.vehicle_id)) throw forbidden("Drivers can only report their own vehicle on an active route");
    } else if (!["dispatcher", "admin"].includes(u.role)) throw forbidden();
  }
  const results: Outcome[] = [];
  const touched = new Set<string>();
  const c = await pool.connect();
  try {
    for (const e of events) {
      await c.query("BEGIN");
      try {
        const v = (await c.query("SELECT id FROM vehicles WHERE id = $1", [e.vehicleId])).rows[0];
        if (!v) throw badRequest(`Unknown vehicle ${e.vehicleId}`);
        let reason = staticCheck(e);
        // serialise per vehicle so the projection and the jump check see a consistent latest point
        await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [e.vehicleId]);
        const proj = (await c.query("SELECT recorded_at FROM vehicle_positions WHERE vehicle_id = $1", [e.vehicleId])).rows[0];
        if (!reason) {
          const prev = (await c.query(
            `SELECT lat, lng, recorded_at FROM gps_events WHERE vehicle_id = $1 AND outcome <> 'rejected' AND recorded_at <= $2 ORDER BY recorded_at DESC LIMIT 1`,
            [e.vehicleId, e.recordedAt])).rows[0];
          if (prev) {
            const km = haversineKm(prev, e);
            const hours = Math.max((Date.parse(e.recordedAt) - +new Date(prev.recorded_at)) / 3600_000, 1 / 3600);
            if (km > 0.5 && km / hours > LIMITS.maxSpeedKmh) reason = "impossible_jump";
          }
        }
        const isLate = !reason && proj && Date.parse(e.recordedAt) <= +new Date(proj.recorded_at);
        const outcome = reason ? "rejected" : isLate ? "late" : "accepted";
        const ins = await c.query(
          `INSERT INTO gps_events (event_id, vehicle_id, lat, lng, speed_kmh, recorded_at, outcome, reject_reason)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (event_id) DO NOTHING RETURNING id`,
          [e.eventId, e.vehicleId, Number.isFinite(e.lat) ? e.lat : 0, Number.isFinite(e.lng) ? e.lng : 0, e.speedKmh ?? null, e.recordedAt, outcome, reason]);
        if (!ins.rows.length) {
          results.push({ eventId: e.eventId, outcome: "duplicate" });
        } else {
          if (outcome === "accepted") {
            await c.query(
              `INSERT INTO vehicle_positions (vehicle_id, lat, lng, speed_kmh, recorded_at) VALUES ($1,$2,$3,$4,$5)
               ON CONFLICT (vehicle_id) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, speed_kmh = EXCLUDED.speed_kmh,
                 recorded_at = EXCLUDED.recorded_at, updated_at = now()
               WHERE vehicle_positions.recorded_at < EXCLUDED.recorded_at`,
              [e.vehicleId, e.lat, e.lng, e.speedKmh ?? null, e.recordedAt]);
            touched.add(e.vehicleId);
          }
          results.push({ eventId: e.eventId, outcome, ...(reason ? { reason } : {}) });
        }
        await c.query("COMMIT");
      } catch (err) {
        await c.query("ROLLBACK").catch(() => {});
        throw err;
      }
    }
    // refresh arrival times for routes whose vehicle moved
    for (const vid of touched) {
      const r = (await c.query("SELECT id FROM routes WHERE vehicle_id = $1 AND status = 'active'", [vid])).rows[0];
      if (r) {
        await c.query("BEGIN");
        await recomputeRoute(c, r.id);
        await c.query("COMMIT");
      }
    }
  } finally {
    c.release();
  }
  const summary = results.reduce<Record<string, number>>((m, r) => ((m[r.outcome] = (m[r.outcome] ?? 0) + 1), m), {});
  return { results, summary };
}
