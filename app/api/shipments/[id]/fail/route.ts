import { authed } from "@/lib/auth";
import { failStop, parseId } from "@/lib/dispatch";
import { body, route } from "@/lib/http";

export const POST = route<RouteContext<"/api/shipments/[id]/fail">>(async (req, ctx) => {
  const u = await authed(req, "driver");
  return failStop(u, parseId((await ctx.params).id), await body(req));
});
