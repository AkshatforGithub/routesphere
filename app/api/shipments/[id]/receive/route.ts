import { authed } from "@/lib/auth";
import { parseId } from "@/lib/dispatch";
import { route } from "@/lib/http";
import { warehouseAction } from "@/lib/shipments";

export const POST = route<RouteContext<"/api/shipments/[id]/receive">>(async (req, ctx) => {
  const u = await authed(req);
  return warehouseAction(u, parseId((await ctx.params).id), "receive");
});
