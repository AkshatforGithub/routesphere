import { authed } from "@/lib/auth";
import { q } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async (req) => {
  await authed(req, "dispatcher", "admin", "warehouse");
  return q(`SELECT v.*, v.service_due < current_date AS service_overdue, p.lat, p.lng, p.speed_kmh, p.recorded_at AS position_at,
                   r.id AS route_id, r.status AS route_status, d.name AS driver_name
              FROM vehicles v LEFT JOIN vehicle_positions p ON p.vehicle_id = v.id
              LEFT JOIN routes r ON r.vehicle_id = v.id AND r.status <> 'completed'
              LEFT JOIN drivers d ON d.id = r.driver_id
             ORDER BY v.depot_id, v.id`);
});
