import { pool } from "./db";
import { haversineKm } from "./geo";
import { ingest, type GpsEvent } from "./gps";

/**
 * Simulated GPS feed: each tick moves every vehicle on an active route ~1 km toward its current stop.
 * Options inject the real-world problems the tracking service must survive.
 */
export async function tick(opts: { duplicate?: boolean; outOfOrder?: boolean; badPoint?: boolean } = {}) {
  const { rows } = await pool.query(
    `SELECT r.vehicle_id, COALESCE(p.lat, d.lat) AS lat, COALESCE(p.lng, d.lng) AS lng, s.lat AS tlat, s.lng AS tlng
       FROM routes r JOIN depots d ON d.id = r.depot_id
       LEFT JOIN vehicle_positions p ON p.vehicle_id = r.vehicle_id
       LEFT JOIN shipments s ON s.route_id = r.id AND s.status = 'out_for_delivery'
      WHERE r.status = 'active'`);
  const now = Date.now();
  const events: GpsEvent[] = [];
  for (const v of rows) {
    if (v.tlat == null) continue;
    const dist = haversineKm(v, { lat: v.tlat, lng: v.tlng });
    const f = dist <= 1 ? 1 : 1 / dist;
    const lat = v.lat + (v.tlat - v.lat) * f, lng = v.lng + (v.tlng - v.lng) * f;
    const ev = { eventId: `${v.vehicle_id}-${now}`, vehicleId: v.vehicle_id, lat: round(lat), lng: round(lng), speedKmh: dist < 0.05 ? 0 : 32, recordedAt: new Date(now).toISOString() };
    events.push(ev);
    if (opts.duplicate) events.push({ ...ev });
    if (opts.outOfOrder) events.push({ ...ev, eventId: `${v.vehicle_id}-${now}-late`, lat: round(v.lat), lng: round(v.lng), recordedAt: new Date(now - 90_000).toISOString() });
    if (opts.badPoint) events.push({ ...ev, eventId: `${v.vehicle_id}-${now}-jump`, lat: round(lat + 0.9), recordedAt: new Date(now + 1000).toISOString() });
  }
  if (!events.length) return { results: [], summary: {} };
  return ingest("system", { events });
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
