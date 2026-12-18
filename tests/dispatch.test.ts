import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, q, q1 } from "@/lib/db";
import { POST as assign } from "@/app/api/dispatch/assign/route";
import { POST as load } from "@/app/api/shipments/[id]/load/route";
import { POST as unassign } from "@/app/api/shipments/[id]/unassign/route";
import { POST as start } from "@/app/api/routes/[id]/start/route";
import { POST as proof } from "@/app/api/shipments/[id]/proof/route";
import { POST as fail } from "@/app/api/shipments/[id]/fail/route";
import { GET as routes } from "@/app/api/routes/route";
import { ctx, PNG, req, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(() => pool.end());

const received = (depot: string) => q<{ id: number; weight_kg: string }>("SELECT id, weight_kg FROM shipments WHERE status = 'received' AND depot_id = $1 ORDER BY id", [depot]);

describe("dispatch", () => {
  it("blocks a vehicle that is overdue for service or in maintenance", async () => {
    const [s] = await received("DEP-N");
    const r1 = await assign(req("POST", "/api/dispatch/assign", "u-dispatch", { shipmentIds: [s.id], vehicleId: "VAN-15", driverId: "DRV-5" }), undefined);
    expect(r1.status).toBe(409);
    expect((await r1.json()).error.message).toMatch(/overdue/);
    const r2 = await assign(req("POST", "/api/dispatch/assign", "u-dispatch", { shipmentIds: [s.id], vehicleId: "TRK-05", driverId: "DRV-4" }), undefined);
    expect((await r2.json()).error.message).toMatch(/maintenance/);
  });

  it("rejects a driver who already has an open route, and non-dispatchers", async () => {
    const [s] = await received("DEP-S");
    const r = await assign(req("POST", "/api/dispatch/assign", "u-dispatch", { shipmentIds: [s.id], vehicleId: "VAN-02", driverId: "DRV-3" }), undefined);
    expect(r.status).toBe(409);
    const w = await assign(req("POST", "/api/dispatch/assign", "u-warehouse", { shipmentIds: [s.id], vehicleId: "VAN-02", driverId: "DRV-4" }), undefined);
    expect(w.status).toBe(403);
  });

  it("concurrent assignment of the same shipment: exactly one wins", async () => {
    const [s] = await received("DEP-S");
    await pool.query("UPDATE vehicles SET status = 'active' WHERE id = 'TRK-05'");
    const [a, b] = await Promise.all([
      assign(req("POST", "/api/dispatch/assign", "u-dispatch", { shipmentIds: [s.id], vehicleId: "VAN-02", driverId: "DRV-4" }), undefined),
      assign(req("POST", "/api/dispatch/assign", "u-admin", { shipmentIds: [s.id], vehicleId: "TRK-05", driverId: "DRV-5" }), undefined),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const row = await q1<{ status: string }>("SELECT status FROM shipments WHERE id = $1", [s.id]);
    expect(row!.status).toBe("assigned");
    await pool.query("UPDATE vehicles SET status = 'maintenance' WHERE id = 'TRK-05'");
  });

  it("rejects an assignment that would overload the vehicle and leaves nothing behind", async () => {
    const ids = (await received("DEP-N")).map((s) => s.id);
    await pool.query("UPDATE shipments SET weight_kg = 400 WHERE id = ANY($1)", [ids]);
    const r = await assign(req("POST", "/api/dispatch/assign", "u-dispatch", { shipmentIds: ids, vehicleId: "VAN-07", driverId: "DRV-2" }), undefined);
    expect(r.status).toBe(409);
    expect((await r.json()).error.message).toMatch(/capacity/i);
    const still = await q1<{ n: number }>("SELECT count(*)::int AS n FROM shipments WHERE id = ANY($1) AND status = 'received'", [ids]);
    expect(still!.n).toBe(ids.length);
  });

  it("assigns, sequences stops and unassigns", async () => {
    const ids = (await received("DEP-N")).slice(0, 2).map((s) => s.id);
    await pool.query("UPDATE shipments SET weight_kg = 50 WHERE id = ANY($1)", [ids]);
    const r = await assign(req("POST", "/api/dispatch/assign", "u-dispatch", { shipmentIds: ids, vehicleId: "VAN-07", driverId: "DRV-2" }), undefined);
    expect(r.status).toBe(200);
    const { routeId, plan } = await r.json();
    expect(routeId).toBe(3);
    expect(plan.stops).toHaveLength(5);
    const seqs = await q<{ stop_seq: number; eta: string }>("SELECT stop_seq, eta FROM shipments WHERE route_id = 3 ORDER BY stop_seq");
    expect(seqs.map((s) => s.stop_seq)).toEqual([1, 2, 3, 4, 5]);
    expect(seqs.every((s) => s.eta)).toBe(true);
    const u = await unassign(req("POST", "/x", "u-dispatch"), ctx({ id: String(ids[0]) }));
    expect(u.status).toBe(200);
    expect((await q1<{ status: string; route_id: number | null }>("SELECT status, route_id FROM shipments WHERE id = $1", [ids[0]]))).toEqual({ status: "received", route_id: null });
  });

  it("driver cannot start until every shipment is loaded; then delivers with proof in sequence", async () => {
    const drv = "u-driver"; // Sam drives route 1 (active); use Lena's route 3 via a temporary driver user
    await pool.query("INSERT INTO users VALUES ('u-lena', 'Lena Park', 'driver', 'DRV-2', NULL, 'DEP-N') ON CONFLICT DO NOTHING");
    const early = await start(req("POST", "/x", "u-lena"), ctx({ id: "3" }));
    expect(early.status).toBe(409);
    const other = await start(req("POST", "/x", drv), ctx({ id: "3" }));
    expect(other.status).toBe(404);
    for (const s of await q<{ id: number }>("SELECT id FROM shipments WHERE route_id = 3 AND status = 'assigned'")) {
      expect((await load(req("POST", "/x", "u-warehouse"), ctx({ id: String(s.id) }))).status).toBe(200);
    }
    expect((await start(req("POST", "/x", "u-lena"), ctx({ id: "3" }))).status).toBe(200);
    const stops = await q<{ id: number; status: string }>("SELECT id, status FROM shipments WHERE route_id = 3 ORDER BY stop_seq");
    expect(stops[0].status).toBe("out_for_delivery");
    expect(stops.slice(1).every((s) => s.status === "in_transit")).toBe(true);

    const notYet = await proof(req("POST", "/x", "u-lena", { recipientName: "Clerk", signature: PNG }), ctx({ id: String(stops[1].id) }));
    expect(notYet.status).toBe(409);
    const badSig = await proof(req("POST", "/x", "u-lena", { recipientName: "Clerk", signature: "javascript:alert(1)" }), ctx({ id: String(stops[0].id) }));
    expect(badSig.status).toBe(400);
    expect((await proof(req("POST", "/x", "u-lena", { recipientName: "Clerk", signature: PNG, photo: PNG }), ctx({ id: String(stops[0].id) }))).status).toBe(200);
    expect((await q1<{ status: string }>("SELECT status FROM shipments WHERE id = $1", [stops[1].id]))!.status).toBe("out_for_delivery");
    const dupe = await proof(req("POST", "/x", "u-lena", { recipientName: "Clerk", signature: PNG }), ctx({ id: String(stops[0].id) }));
    expect(dupe.status).toBe(409);
    const n = await q1<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE idempotency_key = $1", [`delivered:${stops[0].id}`]);
    expect(n!.n).toBe(1);

    for (const s of stops.slice(1)) {
      expect((await fail(req("POST", "/x", "u-lena", { reason: "Closed" }), ctx({ id: String(s.id) }))).status).toBe(200);
    }
    expect((await q1<{ status: string }>("SELECT status FROM routes WHERE id = 3"))!.status).toBe("completed");
  });

  it("route list is scoped by role", async () => {
    const d = await (await routes(req("GET", "/api/routes", "u-driver"), undefined)).json();
    expect(d.map((r: { driver_id: string }) => r.driver_id)).toEqual(["DRV-1"]);
    expect((await routes(req("GET", "/api/routes", "u-customer"), undefined)).status).toBe(403);
  });
});
