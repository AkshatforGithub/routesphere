import { authed } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { tick } from "@/lib/sim";

export const POST = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  return tick((await body(req)) as Record<string, boolean>);
});
