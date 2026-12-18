import { z } from "zod";
import { authed } from "@/lib/auth";
import { q, tx } from "@/lib/db";
import { body, conflict, route } from "@/lib/http";
import { audit } from "@/lib/shipments";

export const GET = route(async (req) => {
  await authed(req, "admin", "dispatcher");
  return q(`SELECT m.*, v.status AS vehicle_status FROM maintenance_records m JOIN vehicles v ON v.id = m.vehicle_id
            ORDER BY m.completed_at IS NOT NULL, m.scheduled_for, m.id`);
});

const schema = z.object({
  vehicleId: z.string().min(1),
  kind: z.enum(["service", "repair", "inspection", "tyres"]),
  notes: z.string().max(300).optional(),
  scheduledFor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  takeOffRoad: z.boolean().default(false),
});

export const POST = route(async (req) => {
  const u = await authed(req, "admin");
  const d = schema.parse(await body(req));
  return tx(async (c) => {
    const v = (await c.query("SELECT id FROM vehicles WHERE id = $1 FOR UPDATE", [d.vehicleId])).rows[0];
    if (!v) throw conflict("Unknown vehicle");
    if (d.takeOffRoad) {
      const open = (await c.query("SELECT id FROM routes WHERE vehicle_id = $1 AND status <> 'completed'", [d.vehicleId])).rows[0];
      if (open) throw conflict(`${d.vehicleId} has open route ${open.id}; finish or reassign it first`);
      await c.query("UPDATE vehicles SET status = 'maintenance' WHERE id = $1", [d.vehicleId]);
    }
    const { rows } = await c.query(
      "INSERT INTO maintenance_records (vehicle_id, kind, notes, scheduled_for, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [d.vehicleId, d.kind, d.notes ?? null, d.scheduledFor, u.id]);
    await audit(c, u.id, "maintenance.scheduled", "vehicle", d.vehicleId, { kind: d.kind });
    return Response.json(rows[0], { status: 201 });
  });
});
