import { authed } from "@/lib/auth";
import { q, q1 } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  const [kpi, byStatus, byDepot, gps, notif, routes] = await Promise.all([
    q1(`SELECT
          count(*) FILTER (WHERE status NOT IN ('delivered','cancelled'))::int AS active,
          count(*) FILTER (WHERE delayed AND status IN ('assigned','picked_up','in_transit','out_for_delivery'))::int AS delayed,
          count(*) FILTER (WHERE status = 'delivered')::int AS delivered,
          round(100.0 * count(*) FILTER (WHERE status = 'delivered' AND delivered_at <= window_end) / NULLIF(count(*) FILTER (WHERE status = 'delivered'), 0))::int AS on_time_pct,
          (SELECT count(*)::int FROM routes WHERE status = 'active') AS vehicles_on_road,
          (SELECT count(*)::int FROM vehicles WHERE status = 'active') AS vehicles_available
        FROM shipments`),
    q("SELECT status, count(*)::int AS n FROM shipments GROUP BY status ORDER BY n DESC"),
    q(`SELECT d.name AS depot, count(s.*)::int AS shipments,
              count(s.*) FILTER (WHERE s.delayed AND s.status NOT IN ('delivered','cancelled'))::int AS delayed,
              count(s.*) FILTER (WHERE s.status = 'delivered')::int AS delivered
         FROM depots d LEFT JOIN shipments s ON s.depot_id = d.id GROUP BY d.name ORDER BY d.name`),
    q("SELECT outcome, count(*)::int AS n FROM gps_events WHERE received_at > now() - interval '24 hours' GROUP BY outcome"),
    q("SELECT status, count(*)::int AS n FROM notifications GROUP BY status"),
    q(`SELECT r.id, r.vehicle_id, r.status, r.planned_km, v.capacity_kg,
              COALESCE(sum(s.weight_kg), 0) AS load_kg, count(s.*)::int AS stops
         FROM routes r JOIN vehicles v ON v.id = r.vehicle_id LEFT JOIN shipments s ON s.route_id = r.id
        WHERE r.status <> 'completed' GROUP BY r.id, v.capacity_kg ORDER BY r.id`),
  ]);
  return { kpi, byStatus, byDepot, gps, notifications: notif, routes };
});
