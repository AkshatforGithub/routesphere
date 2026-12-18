import { authed } from "@/lib/auth";
import { parseId, startRoute } from "@/lib/dispatch";
import { route } from "@/lib/http";

export const POST = route<RouteContext<"/api/routes/[id]/start">>(async (req, ctx) => {
  const u = await authed(req, "driver");
  return startRoute(u, parseId((await ctx.params).id));
});
