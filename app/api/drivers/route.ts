import { authed } from "@/lib/auth";
import { q } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  return q(`SELECT d.id, d.name, d.depot_id, d.active, r.id AS route_id, r.vehicle_id
              FROM drivers d LEFT JOIN routes r ON r.driver_id = d.id AND r.status <> 'completed' ORDER BY d.id`);
});
