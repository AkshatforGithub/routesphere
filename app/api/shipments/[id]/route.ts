import { authed } from "@/lib/auth";
import { parseId } from "@/lib/dispatch";
import { route } from "@/lib/http";
import { shipmentDetail } from "@/lib/shipments";

export const GET = route<RouteContext<"/api/shipments/[id]">>(async (req, ctx) => {
  const u = await authed(req);
  return shipmentDetail(u, parseId((await ctx.params).id));
});
