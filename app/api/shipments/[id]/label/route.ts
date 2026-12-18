import { authed } from "@/lib/auth";
import { pool } from "@/lib/db";
import { parseId } from "@/lib/dispatch";
import { badRequest, conflict, route } from "@/lib/http";
import { createCarrierLabel } from "@/lib/integrations/labels";
import { audit, getVisibleShipment } from "@/lib/shipments";

/** Shipping label from the sandbox carrier. The Idempotency-Key header makes retries return the same label. */
export const POST = route<RouteContext<"/api/shipments/[id]/label">>(async (req, ctx) => {
  const u = await authed(req, "warehouse", "dispatcher", "admin");
  const key = req.headers.get("idempotency-key");
  if (!key || key.length < 8 || key.length > 100) throw badRequest("Idempotency-Key header (8-100 chars) is required");
  const s = await getVisibleShipment(u, parseId((await ctx.params).id));
  const prior = (await pool.query("SELECT * FROM labels WHERE idempotency_key = $1", [key])).rows[0];
  if (prior) {
    if (prior.shipment_id !== s.id) throw conflict("Idempotency-Key was already used for another shipment");
    return Response.json({ ...prior, replayed: true });
  }
  if (["delivered", "cancelled"].includes(s.status)) throw conflict(`No labels for ${s.status} shipments`);
  const { carrierRef, label } = createCarrierLabel(s);
  const { rows } = await pool.query(
    `INSERT INTO labels (shipment_id, idempotency_key, carrier_ref, label_text) VALUES ($1, $2, $3, $4)
     ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key RETURNING *`,
    [s.id, key, carrierRef, label]);
  await audit(pool, u.id, "label.created", "shipment", String(s.id), { carrierRef });
  return Response.json({ ...rows[0], replayed: false }, { status: 201 });
});
