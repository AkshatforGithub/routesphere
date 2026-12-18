import { z } from "zod";
import { authed } from "@/lib/auth";
import { tx } from "@/lib/db";
import { parseId } from "@/lib/dispatch";
import { body, conflict, notFound, route } from "@/lib/http";
import { audit } from "@/lib/shipments";

/** Completing work returns the vehicle to service once nothing else is open; a service resets the due date. */
export const POST = route<RouteContext<"/api/maintenance/[id]/complete">>(async (req, ctx) => {
  const u = await authed(req, "admin");
  const id = parseId((await ctx.params).id);
  const { cost } = z.object({ cost: z.number().min(0).max(100000).optional() }).parse(await body(req));
  return tx(async (c) => {
    const m = (await c.query("SELECT * FROM maintenance_records WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!m) throw notFound("Maintenance record");
    if (m.completed_at) throw conflict("Already completed");
    await c.query("UPDATE maintenance_records SET completed_at = now(), cost = $2 WHERE id = $1", [id, cost ?? null]);
    if (m.kind === "service") await c.query("UPDATE vehicles SET service_due = current_date + 90 WHERE id = $1", [m.vehicle_id]);
    const open = (await c.query("SELECT count(*)::int AS n FROM maintenance_records WHERE vehicle_id = $1 AND completed_at IS NULL AND kind IN ('repair','service')", [m.vehicle_id])).rows[0].n;
    if (open === 0) await c.query("UPDATE vehicles SET status = 'active' WHERE id = $1 AND status = 'maintenance'", [m.vehicle_id]);
    await audit(c, u.id, "maintenance.completed", "vehicle", m.vehicle_id, { record: id });
    return (await c.query("SELECT *, service_due < current_date AS service_overdue FROM vehicles WHERE id = $1", [m.vehicle_id])).rows[0];
  });
});
