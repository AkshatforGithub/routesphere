import { authed } from "@/lib/auth";
import { load, parseId } from "@/lib/dispatch";
import { route } from "@/lib/http";

export const POST = route<RouteContext<"/api/shipments/[id]/load">>(async (req, ctx) => {
  const u = await authed(req);
  return load(u, parseId((await ctx.params).id));
});
