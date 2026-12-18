import { authed } from "@/lib/auth";
import { q } from "@/lib/db";
import { forbidden, route } from "@/lib/http";

// Open routes with their stops and the vehicle's latest trusted position.
export const GET = route(async (req) => {
  const u = await authed(req);
  if (u.role === "customer") throw forbidden();
  const cond = u.role === "driver" ? "r.driver_id = $1" : u.role === "warehouse" ? "r.depot_id = $1" : "$1::text IS NULL";
  const arg = u.role === "driver" ? u.driver_id : u.role === "warehouse" ? u.depot_id : null;
  const all = new URL(req.url).searchParams.get("all") === "true";
  return q(
    `SELECT r.id, r.vehicle_id, r.driver_id, d.name AS driver_name, r.depot_id, r.status, r.planned_km, r.started_at, r.completed_at,
            v.capacity_kg, p.lat AS pos_lat, p.lng AS pos_lng, p.recorded_at AS pos_at,
            COALESCE(json_agg(json_build_object('id', s.id, 'code', s.code, 'recipient', s.recipient, 'address', s.address,
              'lat', s.lat, 'lng', s.lng, 'status', s.status, 'seq', s.stop_seq, 'eta', s.eta, 'delayed', s.delayed,
              'window_start', s.window_start, 'window_end', s.window_end, 'weight_kg', s.weight_kg, 'notes', s.notes)
              ORDER BY s.stop_seq) FILTER (WHERE s.id IS NOT NULL), '[]') AS stops
       FROM routes r JOIN drivers d ON d.id = r.driver_id JOIN vehicles v ON v.id = r.vehicle_id
       LEFT JOIN vehicle_positions p ON p.vehicle_id = r.vehicle_id
       LEFT JOIN shipments s ON s.route_id = r.id
      WHERE ${cond} AND (${all ? "true" : "r.status <> 'completed'"})
      GROUP BY r.id, d.name, v.capacity_kg, p.lat, p.lng, p.recorded_at
      ORDER BY r.status, r.id`,
    [arg],
  );
});
