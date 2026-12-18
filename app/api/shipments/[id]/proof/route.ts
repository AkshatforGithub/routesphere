import { authed } from "@/lib/auth";
import { deliver, parseId } from "@/lib/dispatch";
import { body, route } from "@/lib/http";

export const POST = route<RouteContext<"/api/shipments/[id]/proof">>(async (req, ctx) => {
  const u = await authed(req, "driver");
  return deliver(u, parseId((await ctx.params).id), await body(req));
});
