import type { PoolClient } from "pg";
import { pool } from "./db";
import { roadKm, type Pt } from "./geo";
import { enqueue } from "./notifications";

export const AVG_SPEED_KMH = 28;
export const SERVICE_MIN = 6;
const MIN = 60_000;

/** Arrival time at each stop in order: travel at average speed, wait for the window to open, then service time. */
export function etaChain(start: Pt, startTime: number, stops: (Pt & { windowStart: number })[], speed = AVG_SPEED_KMH) {
  let pos = start, t = startTime;
  return stops.map((s, i) => {
    const arrival = Math.max(t + (roadKm(pos, s) / speed) * 60 * MIN, s.windowStart);
    // the stop currently being served (first one) starts its service on arrival
    t = arrival + (i === 0 && roadKm(pos, s) < 0.05 ? 0 : SERVICE_MIN * MIN);
    pos = s;
    return arrival;
  });
}

const OPEN = ["assigned", "picked_up", "in_transit", "out_for_delivery"];

/** Recomputes ETAs for one route from the vehicle's latest trusted position (or its depot). Returns newly delayed shipment ids. */
export async function recomputeRoute(c: PoolClient, routeId: number, now = Date.now()) {
  const r = (await c.query(
    `SELECT r.*, d.lat AS depot_lat, d.lng AS depot_lng, p.lat AS pos_lat, p.lng AS pos_lng
       FROM routes r JOIN depots d ON d.id = r.depot_id LEFT JOIN vehicle_positions p ON p.vehicle_id = r.vehicle_id
      WHERE r.id = $1`, [routeId])).rows[0];
  if (!r || r.status === "completed") return [];
  const start = r.status === "active" && r.pos_lat != null ? { lat: r.pos_lat, lng: r.pos_lng } : { lat: r.depot_lat, lng: r.depot_lng };
  const stops = (await c.query(
    `SELECT id, lat, lng, window_start, window_end, delayed FROM shipments WHERE route_id = $1 AND status = ANY($2) ORDER BY stop_seq FOR UPDATE`,
    [routeId, OPEN])).rows;
  const etas = etaChain(start, now, stops.map((s) => ({ lat: s.lat, lng: s.lng, windowStart: new Date(s.window_start).getTime() })));
  const newlyDelayed: number[] = [];
  for (let i = 0; i < stops.length; i++) {
    const delayed = etas[i] > new Date(stops[i].window_end).getTime();
    if (delayed && !stops[i].delayed) newlyDelayed.push(stops[i].id);
    await c.query("UPDATE shipments SET eta = $2, delayed = $3 WHERE id = $1", [stops[i].id, new Date(etas[i]), delayed]);
  }
  return newlyDelayed;
}

/** Delay detection across open routes. Notifications are keyed per shipment and window, so reruns never double-send. */
export async function detectDelays() {
  const routes = (await pool.query("SELECT id FROM routes WHERE status <> 'completed' ORDER BY id")).rows;
  const flagged: number[] = [];
  for (const { id } of routes) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const ids = await recomputeRoute(c, id);
      for (const sid of ids) {
        const s = (await c.query("SELECT s.code, s.window_end, c.email FROM shipments s JOIN customers c ON c.id = s.customer_id WHERE s.id = $1", [sid])).rows[0];
        await enqueue(c, { shipmentId: sid, channel: "email", recipient: s.email, message: `Shipment ${s.code} is running late. We will update you with a new arrival time.`, key: `delay:${sid}:${new Date(s.window_end).getTime()}` });
      }
      await c.query("COMMIT");
      flagged.push(...ids);
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  const delayed = (await pool.query("SELECT count(*)::int AS n FROM shipments WHERE delayed AND status = ANY($1)", [OPEN])).rows[0].n;
  return { routesChecked: routes.length, newlyDelayed: flagged, delayedNow: delayed };
}
