import { q, q1 } from "@/lib/db";
import { notFound, route } from "@/lib/http";

/**
 * Public tracking by code. Shows only what a recipient needs: status, window, ETA and history.
 * The vehicle position appears only while this shipment is out for delivery, rounded to ~100 m.
 */
export const GET = route<RouteContext<"/api/track/[code]">>(async (_req, ctx) => {
  const { code } = await ctx.params;
  if (!/^[A-Z0-9]{4,20}$/.test(code)) throw notFound("Shipment");
  const s = await q1<{ id: number; code: string; status: string; recipient: string; window_start: string; window_end: string; eta: string | null; delayed: boolean; delivered_at: string | null; lat: number; lng: number; route_id: number | null }>(
    `SELECT id, code, status, recipient, window_start, window_end, eta, delayed, delivered_at, lat, lng, route_id FROM shipments WHERE tracking_code = $1`, [code]);
  if (!s) throw notFound("Shipment");
  const history = await q("SELECT to_status AS status, at FROM shipment_events WHERE shipment_id = $1 ORDER BY at, id", [s.id]);
  let vehicle = null;
  if (s.status === "out_for_delivery") {
    const p = await q1<{ lat: number; lng: number; recorded_at: string }>(
      "SELECT p.lat, p.lng, p.recorded_at FROM vehicle_positions p JOIN routes r ON r.vehicle_id = p.vehicle_id WHERE r.id = $1", [s.route_id]);
    if (p) vehicle = { lat: Math.round(p.lat * 1000) / 1000, lng: Math.round(p.lng * 1000) / 1000, updatedAt: p.recorded_at };
  }
  const proof = s.status === "delivered" ? await q1("SELECT recipient_name, captured_at FROM proofs WHERE shipment_id = $1", [s.id]) : null;
  const stopsBefore = s.status === "in_transit" || s.status === "out_for_delivery"
    ? (await q1<{ n: number }>("SELECT count(*)::int AS n FROM shipments x WHERE x.route_id = $1 AND x.status IN ('in_transit','out_for_delivery') AND x.stop_seq < (SELECT stop_seq FROM shipments WHERE id = $2)", [s.route_id, s.id]))!.n
    : null;
  return {
    code: s.code, status: s.status, recipient: s.recipient, windowStart: s.window_start, windowEnd: s.window_end,
    eta: s.eta, delayed: s.delayed, deliveredAt: s.delivered_at, destination: { lat: Math.round(s.lat * 1000) / 1000, lng: Math.round(s.lng * 1000) / 1000 },
    stopsBefore, vehicle, proof, history,
  };
});
