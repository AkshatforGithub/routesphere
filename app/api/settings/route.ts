import { z } from "zod";
import { authed } from "@/lib/auth";
import { pool } from "@/lib/db";
import { body, route } from "@/lib/http";
import { allSettings, setSetting } from "@/lib/settings";
import { audit } from "@/lib/shipments";

export const GET = route(async (req) => {
  await authed(req, "admin", "dispatcher");
  return allSettings();
});

const schema = z.object({
  notify_mode: z.enum(["ok", "flaky", "down"]).optional(),
  geocode_mode: z.enum(["ok", "down"]).optional(),
  ai_enabled: z.enum(["true", "false"]).optional(),
  assistant_prompt: z.string().regex(/^ops-assistant@v\d+$/).optional(),
});

export const PUT = route(async (req) => {
  const u = await authed(req, "admin");
  const d = schema.strict().parse(await body(req));
  for (const [k, v] of Object.entries(d)) if (v != null) await setSetting(k, v);
  await audit(pool, u.id, "settings.changed", "settings", "global", d);
  return allSettings();
});
