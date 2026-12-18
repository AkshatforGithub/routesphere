import type { PoolClient } from "pg";
import { z } from "zod";
import { requireRole, type User } from "./auth";
import { tx } from "./db";
import { recomputeRoute } from "./eta";
import { badRequest, conflict, forbidden, notFound } from "./http";
import { enqueue } from "./notifications";
import { planRoute } from "./routing";
import { audit, getVisibleShipment, transition } from "./shipments";

export const assignSchema = z.object({
  shipmentIds: z.array(z.number().int().positive()).min(1).max(30),
  vehicleId: z.string().min(1),
  driverId: z.string().min(1),
  expectedVersions: z.record(z.string(), z.number().int()).optional(),
});

/** Re-sequences a planned route with the optimizer; returns the plan (caller rejects if anything did not fit). */
export async function replan(c: PoolClient, routeId: number) {
  const r = (await c.query(
    `SELECT r.id, v.capacity_kg, d.lat, d.lng FROM routes r JOIN vehicles v ON v.id = r.vehicle_id JOIN depots d ON d.id = r.depot_id WHERE r.id = $1`,
    [routeId])).rows[0];
  const stops = (await c.query(
    `SELECT id, lat, lng, weight_kg, window_start, window_end FROM shipments WHERE route_id = $1 AND status IN ('assigned', 'picked_up') ORDER BY id`,
    [routeId])).rows;
  const plan = planRoute({
    start: { lat: r.lat, lng: r.lng }, startTime: Date.now(), capacityKg: Number(r.capacity_kg),
    stops: stops.map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, weightKg: Number(s.weight_kg), windowStart: +new Date(s.window_start), windowEnd: +new Date(s.window_end) })),
  });
  if (plan.unassigned.length) return plan;
  for (const p of plan.stops) {
    await c.query("UPDATE shipments SET stop_seq = $2 WHERE id = $1", [p.id, p.seq]);
  }
  await c.query("UPDATE routes SET planned_km = $2 WHERE id = $1", [routeId, plan.totalKm]);
  await recomputeRoute(c, routeId);
  return plan;
}

/**
 * Assign received shipments to a vehicle and driver. Concurrency: vehicle, driver and shipment rows are locked
 * FOR UPDATE inside one transaction, so two dispatchers racing on the same shipment get one success and one 409.
 */
export async function assign(u: User, raw: unknown) {
  requireRole(u, "dispatcher", "admin");
  const d = assignSchema.parse(raw);
  return tx(async (c) => {
    const v = (await c.query("SELECT *, service_due < current_date AS overdue FROM vehicles WHERE id = $1 FOR UPDATE", [d.vehicleId])).rows[0];
    if (!v) throw notFound("Vehicle");
    if (v.status !== "active") throw conflict(`${v.id} is ${v.status} and cannot take shipments`);
    if (v.overdue) throw conflict(`${v.id} is overdue for service and cannot be dispatched`);
    const drv = (await c.query("SELECT * FROM drivers WHERE id = $1 FOR UPDATE", [d.driverId])).rows[0];
    if (!drv) throw notFound("Driver");
    if (!drv.active) throw conflict(`${drv.name} is not active`);

    let route = (await c.query("SELECT * FROM routes WHERE vehicle_id = $1 AND status <> 'completed' FOR UPDATE", [v.id])).rows[0];
    if (route) {
      if (route.status === "active") throw conflict(`${v.id} is already on the road; add to its next route later`);
      if (route.driver_id !== drv.id) throw conflict(`${v.id} already has a planned route for another driver`);
    } else {
      const other = (await c.query("SELECT id, vehicle_id FROM routes WHERE driver_id = $1 AND status <> 'completed'", [drv.id])).rows[0];
      if (other) throw conflict(`${drv.name} already has route ${other.id} on ${other.vehicle_id}`);
      route = (await c.query(
        "INSERT INTO routes (vehicle_id, driver_id, depot_id, created_by) VALUES ($1, $2, $3, $4) RETURNING *",
        [v.id, drv.id, v.depot_id, u.id])).rows[0];
    }

    const ships = (await c.query("SELECT id, code, status, depot_id, version FROM shipments WHERE id = ANY($1) ORDER BY id FOR UPDATE", [d.shipmentIds])).rows;
    if (ships.length !== new Set(d.shipmentIds).size) throw notFound("One or more shipments");
    const bad = ships.filter((s) => s.status !== "received");
    if (bad.length) throw conflict("Only received shipments can be assigned", bad.map((s) => ({ code: s.code, status: s.status })));
    const wrongDepot = ships.filter((s) => s.depot_id !== v.depot_id);
    if (wrongDepot.length) throw conflict(`Shipments are at another depot than ${v.id}`, wrongDepot.map((s) => s.code));
    if (d.expectedVersions) {
      const stale = ships.filter((s) => d.expectedVersions![s.id] != null && d.expectedVersions![s.id] !== s.version);
      if (stale.length) throw conflict("Shipments changed since you loaded them; refresh and try again", stale.map((s) => s.code));
    }
    for (const s of ships) await transition(c, s.id, "assigned", u.id, `${v.id} / ${drv.name}`, `, route_id = ${Number(route.id)}`);

    const plan = await replan(c, route.id);
    if (plan.unassigned.length) {
      throw conflict(`Over capacity for ${v.id} (${v.capacity_kg} kg)`, { unassigned: plan.unassigned.map((x) => x.id) });
    }
    await audit(c, u.id, "route.assigned", "route", String(route.id), { vehicle: v.id, driver: drv.id, shipments: d.shipmentIds });
    return { routeId: route.id as number, plan };
  });
}

export async function unassign(u: User, shipmentId: number) {
  requireRole(u, "dispatcher", "admin");
  return tx(async (c) => {
    const s = (await c.query("SELECT * FROM shipments WHERE id = $1 FOR UPDATE", [shipmentId])).rows[0];
    if (!s) throw notFound("Shipment");
    if (s.status !== "assigned") throw conflict(`Only assigned shipments can be unassigned (this one is ${s.status})`);
    const routeId = s.route_id;
    await transition(c, shipmentId, "received", u.id, "unassigned", ", route_id = NULL, stop_seq = NULL, eta = NULL, delayed = false");
    const left = (await c.query("SELECT count(*)::int AS n FROM shipments WHERE route_id = $1 AND status IN ('assigned','picked_up')", [routeId])).rows[0].n;
    if (left === 0) await c.query("DELETE FROM routes WHERE id = $1 AND status = 'planned' AND NOT EXISTS (SELECT 1 FROM shipments WHERE route_id = $1)", [routeId]);
    else await replan(c, routeId);
    await audit(c, u.id, "shipment.unassigned", "shipment", String(shipmentId));
    return { ok: true };
  });
}

/** Warehouse loading scan: assigned -> picked_up. */
export async function load(u: User, shipmentId: number) {
  requireRole(u, "warehouse", "admin");
  const s = await getVisibleShipment(u, shipmentId);
  if (s.status !== "assigned") throw conflict(`Only assigned shipments can be loaded (this one is ${s.status})`);
  return tx(async (c) => transition(c, shipmentId, "picked_up", u.id, "loaded"));
}

async function driverRoute(c: PoolClient, u: User, routeId: number) {
  if (u.role !== "driver") throw forbidden("Only the assigned driver can do this");
  const r = (await c.query("SELECT * FROM routes WHERE id = $1 FOR UPDATE", [routeId])).rows[0];
  if (!r || r.driver_id !== u.driver_id) throw notFound("Route");
  return r;
}

export async function startRoute(u: User, routeId: number) {
  return tx(async (c) => {
    const r = await driverRoute(c, u, routeId);
    if (r.status !== "planned") throw conflict(`Route is already ${r.status}`);
    const stops = (await c.query("SELECT id, status FROM shipments WHERE route_id = $1 AND status IN ('assigned','picked_up') ORDER BY stop_seq", [routeId])).rows;
    const notLoaded = stops.filter((s) => s.status === "assigned").length;
    if (notLoaded) throw conflict(`${notLoaded} shipment(s) not loaded yet; ask the warehouse to scan them`);
    if (!stops.length) throw conflict("Route has no stops");
    for (const s of stops) await transition(c, s.id, "in_transit", u.id);
    await transition(c, stops[0].id, "out_for_delivery", u.id);
    await c.query("UPDATE routes SET status = 'active', started_at = now() WHERE id = $1", [routeId]);
    await recomputeRoute(c, routeId);
    await audit(c, u.id, "route.started", "route", String(routeId));
    return { ok: true };
  });
}

/** After a stop finishes: the next stop goes out for delivery; the route completes when nothing is left. */
async function advance(c: PoolClient, routeId: number, actor: string) {
  const next = (await c.query("SELECT id FROM shipments WHERE route_id = $1 AND status = 'in_transit' ORDER BY stop_seq LIMIT 1", [routeId])).rows[0];
  if (next) {
    await transition(c, next.id, "out_for_delivery", actor);
    await recomputeRoute(c, routeId);
  } else {
    await c.query("UPDATE routes SET status = 'completed', completed_at = now() WHERE id = $1", [routeId]);
  }
}

const dataUrl = (max: number) => z.string().regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "must be an image data URL").max(max);
export const proofSchema = z.object({
  recipientName: z.string().trim().min(2).max(80),
  signature: dataUrl(200_000),
  photo: dataUrl(700_000).optional(),
});

async function ownStop(c: PoolClient, u: User, shipmentId: number) {
  if (u.role !== "driver") throw forbidden("Only the assigned driver can do this");
  const s = (await c.query(
    `SELECT s.*, r.driver_id, c.email FROM shipments s JOIN routes r ON r.id = s.route_id JOIN customers c ON c.id = s.customer_id WHERE s.id = $1 FOR UPDATE OF s`,
    [shipmentId])).rows[0];
  if (!s || s.driver_id !== u.driver_id) throw notFound("Shipment");
  if (s.status !== "out_for_delivery") throw conflict(`This stop is ${s.status}, not out for delivery`);
  return s;
}

export async function deliver(u: User, shipmentId: number, raw: unknown) {
  const p = proofSchema.parse(raw);
  return tx(async (c) => {
    const s = await ownStop(c, u, shipmentId);
    await c.query("INSERT INTO proofs (shipment_id, recipient_name, photo, signature, captured_by) VALUES ($1, $2, $3, $4, $5)", [shipmentId, p.recipientName, p.photo ?? null, p.signature, u.id]);
    await transition(c, shipmentId, "delivered", u.id, `signed by ${p.recipientName}`, ", delivered_at = now(), delayed = false");
    await enqueue(c, { shipmentId, channel: "email", recipient: s.email, message: `Your shipment ${s.code} was delivered and signed for by ${p.recipientName}.`, key: `delivered:${shipmentId}` });
    await advance(c, s.route_id, u.id);
    return { ok: true };
  });
}

export async function failStop(u: User, shipmentId: number, raw: unknown) {
  const { reason } = z.object({ reason: z.string().trim().min(3).max(200) }).parse(raw);
  return tx(async (c) => {
    const s = await ownStop(c, u, shipmentId);
    await transition(c, shipmentId, "failed", u.id, reason);
    await enqueue(c, { shipmentId, channel: "email", recipient: s.email, message: `We could not deliver ${s.code}: ${reason}. It will return to the depot.`, key: `failed:${shipmentId}:${s.version}` });
    await advance(c, s.route_id, u.id);
    return { ok: true };
  });
}

export function parseId(v: string) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw badRequest("Invalid id");
  return n;
}

/** Moves an in-transit stop to be the next one after the current stop, then refreshes ETAs. */
export async function prioritizeStop(c: PoolClient, actor: string, shipmentId: number) {
  const s = (await c.query("SELECT id, route_id, status FROM shipments WHERE id = $1 FOR UPDATE", [shipmentId])).rows[0];
  if (!s) throw notFound("Shipment");
  if (s.status !== "in_transit") throw conflict(`Only in-transit stops can be moved (this one is ${s.status})`);
  const open = (await c.query("SELECT id, status FROM shipments WHERE route_id = $1 AND status IN ('out_for_delivery','in_transit') ORDER BY stop_seq FOR UPDATE", [s.route_id])).rows;
  const current = open.filter((x) => x.status === "out_for_delivery").map((x) => x.id);
  const rest = open.filter((x) => x.status === "in_transit" && x.id !== shipmentId).map((x) => x.id);
  const base = (await c.query("SELECT COALESCE(min(stop_seq), 1) AS m FROM shipments WHERE route_id = $1 AND status IN ('out_for_delivery','in_transit')", [s.route_id])).rows[0].m;
  const order = [...current, shipmentId, ...rest];
  for (let i = 0; i < order.length; i++) await c.query("UPDATE shipments SET stop_seq = $2 WHERE id = $1", [order[i], 1000 + i]);
  for (let i = 0; i < order.length; i++) await c.query("UPDATE shipments SET stop_seq = $2 WHERE id = $1", [order[i], Number(base) + i]);
  await recomputeRoute(c, s.route_id);
  await audit(c, actor, "route.stop_prioritized", "shipment", String(shipmentId), { route: s.route_id });
  return { routeId: s.route_id as number, order };
}
