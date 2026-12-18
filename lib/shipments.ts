import type { PoolClient } from "pg";
import { z } from "zod";
import type { User } from "./auth";
import { q, q1, tx } from "./db";
import { haversineKm } from "./geo";
import { ApiError, badRequest, conflict, forbidden, notFound } from "./http";
import { geocode } from "./integrations/geocode";
import { ProviderError } from "./integrations/util";

export type Shipment = {
  id: number; code: string; tracking_code: string; customer_id: string; depot_id: string; recipient: string; address: string;
  lat: number; lng: number; weight_kg: string; window_start: string; window_end: string; notes: string | null; status: string;
  route_id: number | null; stop_seq: number | null; eta: string | null; delayed: boolean; delivered_at: string | null; version: number;
};

/** Row-level visibility. Returns an SQL condition on alias s and its params, numbered from `start`. */
export function visibility(u: User, start = 1): { sql: string; params: unknown[] } {
  switch (u.role) {
    case "admin":
    case "dispatcher":
      return { sql: "true", params: [] };
    case "warehouse":
      return { sql: `s.depot_id = $${start}`, params: [u.depot_id] };
    case "driver":
      return { sql: `s.route_id IN (SELECT id FROM routes WHERE driver_id = $${start})`, params: [u.driver_id] };
    case "customer":
      return { sql: `s.customer_id = $${start}`, params: [u.customer_id] };
  }
}

export const listQuery = z.object({
  status: z.string().optional(),
  depot: z.string().optional(),
  q: z.string().max(60).optional(),
  delayed: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export async function listShipments(u: User, raw: Record<string, string>) {
  const f = listQuery.parse(raw);
  const v = visibility(u);
  const params: unknown[] = [...v.params];
  const where = [v.sql];
  const add = (sql: string, val: unknown) => { params.push(val); where.push(sql.replace("?", `$${params.length}`)); };
  if (f.status) add("s.status = ANY(string_to_array(?, ','))", f.status);
  if (f.depot) add("s.depot_id = ?", f.depot);
  if (f.delayed) add("s.delayed = ?", f.delayed === "true");
  if (f.q) {
    params.push(`%${f.q}%`);
    where.push(`(s.code ILIKE $${params.length} OR s.recipient ILIKE $${params.length})`);
  }
  const w = where.join(" AND ");
  const total = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM shipments s WHERE ${w}`, params);
  const rows = await q<Shipment & { vehicle_id: string | null; driver_name: string | null }>(
    `SELECT s.*, r.vehicle_id, d.name AS driver_name FROM shipments s
       LEFT JOIN routes r ON r.id = s.route_id LEFT JOIN drivers d ON d.id = r.driver_id
     WHERE ${w} ORDER BY s.delayed DESC, s.window_start LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`,
    params,
  );
  return { items: rows, page: f.page, pageSize: f.pageSize, total: total?.n ?? 0 };
}

export async function getVisibleShipment(u: User, id: number) {
  const v = visibility(u, 2);
  const s = await q1<Shipment & { vehicle_id: string | null; driver_id: string | null }>(
    `SELECT s.*, r.vehicle_id, r.driver_id FROM shipments s LEFT JOIN routes r ON r.id = s.route_id WHERE s.id = $1 AND ${v.sql}`,
    [id, ...v.params],
  );
  if (!s) throw notFound("Shipment"); // same answer whether it doesn't exist or isn't yours
  return s;
}

export async function shipmentDetail(u: User, id: number) {
  const s = await getVisibleShipment(u, id);
  const events = await q("SELECT from_status, to_status, actor, note, at FROM shipment_events WHERE shipment_id = $1 ORDER BY at, id", [id]);
  const proof = await q1("SELECT recipient_name, captured_at, captured_by, photo IS NOT NULL AS has_photo FROM proofs WHERE shipment_id = $1", [id]);
  const label = await q1("SELECT carrier_ref, created_at FROM labels WHERE shipment_id = $1 ORDER BY id LIMIT 1", [id]);
  return { ...s, events, proof, label };
}

export const createSchema = z.object({
  customerId: z.string().optional(),
  recipient: z.string().trim().min(2).max(120),
  address: z.string().trim().min(5).max(200),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  weightKg: z.number().positive().max(5000),
  windowStart: z.string().datetime({ offset: true }),
  windowEnd: z.string().datetime({ offset: true }),
  notes: z.string().max(500).optional(),
}).refine((d) => Date.parse(d.windowEnd) > Date.parse(d.windowStart), { message: "windowEnd must be after windowStart", path: ["windowEnd"] })
  .refine((d) => (d.lat == null) === (d.lng == null), { message: "Give both lat and lng, or neither", path: ["lat"] });

export async function createShipment(u: User, raw: unknown) {
  if (!["customer", "warehouse", "dispatcher", "admin"].includes(u.role)) throw forbidden();
  const d = createSchema.parse(raw);
  const customerId = u.role === "customer" ? u.customer_id! : d.customerId;
  if (!customerId) throw badRequest("customerId is required");
  let pos = d.lat != null ? { lat: d.lat, lng: d.lng! } : null;
  if (!pos) {
    try {
      pos = await geocode(d.address);
    } catch (e) {
      const status = e instanceof ProviderError && e.status === 429 ? 429 : 503;
      throw new ApiError(status, "geocoding_unavailable", "Could not locate the address right now. Try again, or enter coordinates.");
    }
  }
  const depots = await q<{ id: string; lat: number; lng: number }>("SELECT id, lat, lng FROM depots");
  const depot = depots.sort((a, b) => haversineKm(a, pos!) - haversineKm(b, pos!))[0];
  return tx(async (c) => {
    const n = (await c.query("SELECT nextval('shipments_id_seq') AS n")).rows[0].n as string;
    const code = `SHP-${10460 + Number(n)}`;
    const tracking = `RS${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
    const { rows } = await c.query(
      `INSERT INTO shipments (id, code, tracking_code, customer_id, depot_id, recipient, address, lat, lng, weight_kg, window_start, window_end, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [n, code, tracking, customerId, depot.id, d.recipient, d.address, pos!.lat, pos!.lng, d.weightKg, d.windowStart, d.windowEnd, d.notes ?? null],
    );
    await c.query("INSERT INTO shipment_events (shipment_id, from_status, to_status, actor) VALUES ($1, NULL, 'created', $2)", [n, u.id]);
    await audit(c, u.id, "shipment.created", "shipment", String(n), { code });
    return rows[0] as Shipment;
  });
}

/** Status change inside a transaction; the DB trigger rejects moves not in status_transitions. */
export async function transition(c: PoolClient, id: number, to: string, actor: string, note: string | null = null, extra = "") {
  const prev = await c.query("SELECT status FROM shipments WHERE id = $1 FOR UPDATE", [id]);
  if (!prev.rows[0]) throw notFound("Shipment");
  const { rows } = await c.query(`UPDATE shipments SET status = $2 ${extra} WHERE id = $1 RETURNING *`, [id, to]);
  await c.query("INSERT INTO shipment_events (shipment_id, from_status, to_status, actor, note) VALUES ($1, $2, $3, $4, $5)", [id, prev.rows[0].status, to, actor, note]);
  return rows[0] as Shipment;
}

export async function audit(c: Pick<PoolClient, "query">, actor: string, action: string, entity: string, entityId: string, detail: unknown = null) {
  await c.query("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES ($1,$2,$3,$4,$5)", [actor, action, entity, entityId, detail]);
}

/** Warehouse actions: receive inbound, return failed deliveries, cancel. */
export async function warehouseAction(u: User, id: number, action: "receive" | "cancel") {
  if (!["warehouse", "dispatcher", "admin"].includes(u.role)) throw forbidden();
  const s = await getVisibleShipment(u, id);
  return tx(async (c) => {
    if (action === "receive") {
      if (!["created", "failed"].includes(s.status)) throw conflict(`Cannot receive a shipment that is ${s.status}`);
      const out = await transition(c, id, "received", u.id, s.status === "failed" ? "returned to warehouse" : null, ", route_id = NULL, stop_seq = NULL, eta = NULL, delayed = false");
      await audit(c, u.id, "shipment.received", "shipment", String(id));
      return out;
    }
    const out = await transition(c, id, "cancelled", u.id, null, ", route_id = NULL, stop_seq = NULL, eta = NULL");
    await audit(c, u.id, "shipment.cancelled", "shipment", String(id));
    return out;
  });
}
