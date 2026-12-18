import { authed } from "@/lib/auth";
import { unassign, parseId } from "@/lib/dispatch";
import { route } from "@/lib/http";

export const POST = route<RouteContext<"/api/shipments/[id]/unassign">>(async (req, ctx) => {
  const u = await authed(req);
  return unassign(u, parseId((await ctx.params).id));
});
