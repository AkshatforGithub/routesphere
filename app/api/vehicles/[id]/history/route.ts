import { authed } from "@/lib/auth";
import { pool, q } from "@/lib/db";
import { route } from "@/lib/http";
import { audit } from "@/lib/shipments";

// Location history is sensitive: dispatchers and admins only, and every read is audited.
export const GET = route<RouteContext<"/api/vehicles/[id]/history">>(async (req, ctx) => {
  const u = await authed(req, "dispatcher", "admin");
  const { id } = await ctx.params;
  const hours = Math.min(Math.max(Number(new URL(req.url).searchParams.get("hours") ?? 8), 1), 24);
  await audit(pool, u.id, "location_history.viewed", "vehicle", id, { hours });
  return q(`SELECT event_id, lat, lng, speed_kmh, recorded_at, received_at, outcome, reject_reason FROM gps_events
             WHERE vehicle_id = $1 AND recorded_at > now() - make_interval(hours => $2) ORDER BY recorded_at`, [id, hours]);
});
