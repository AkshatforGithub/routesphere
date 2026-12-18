import { authed } from "@/lib/auth";
import { assign } from "@/lib/dispatch";
import { body, route } from "@/lib/http";

export const POST = route(async (req) => {
  const u = await authed(req, "dispatcher", "admin");
  return assign(u, await body(req));
});
