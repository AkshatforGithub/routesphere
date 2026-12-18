import { authed } from "@/lib/auth";
import { q } from "@/lib/db";
import { route } from "@/lib/http";

// Fleet-wide event stream for the dispatcher console.
export const GET = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  return q(`SELECT event_id, vehicle_id, lat, lng, speed_kmh, recorded_at, received_at, outcome, reject_reason
              FROM gps_events ORDER BY received_at DESC, id DESC LIMIT 25`);
});
