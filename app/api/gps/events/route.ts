import { authed } from "@/lib/auth";
import { ingest } from "@/lib/gps";
import { body, route } from "@/lib/http";

export const POST = route(async (req) => {
  const u = await authed(req);
  const b = (await body(req)) as { events?: unknown };
  return ingest(u, Array.isArray(b?.events) ? b : { events: [b] });
});
