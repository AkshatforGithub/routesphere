import { authed } from "@/lib/auth";
import { parseId } from "@/lib/dispatch";
import { conflict, route } from "@/lib/http";
import { requeue } from "@/lib/notifications";
import { audit } from "@/lib/shipments";
import { pool } from "@/lib/db";

export const POST = route<RouteContext<"/api/notifications/[id]/retry">>(async (req, ctx) => {
  const u = await authed(req, "admin");
  const id = parseId((await ctx.params).id);
  if (!(await requeue(id))) throw conflict("Only dead notifications can be requeued");
  await audit(pool, u.id, "notification.requeued", "notification", String(id));
  return { ok: true };
});
