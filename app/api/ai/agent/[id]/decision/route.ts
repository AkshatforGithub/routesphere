import { z } from "zod";
import { authed } from "@/lib/auth";
import { decide } from "@/lib/ai/agent";
import { parseId } from "@/lib/dispatch";
import { body, route } from "@/lib/http";

export const POST = route<RouteContext<"/api/ai/agent/[id]/decision">>(async (req, ctx) => {
  const u = await authed(req, "dispatcher", "admin");
  const { approve } = z.object({ approve: z.boolean() }).parse(await body(req));
  return decide(u, parseId((await ctx.params).id), approve);
});
