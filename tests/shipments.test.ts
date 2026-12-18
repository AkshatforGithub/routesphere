import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, q1 } from "@/lib/db";
import { GET as list, POST as create } from "@/app/api/shipments/route";
import { GET as detail } from "@/app/api/shipments/[id]/route";
import { POST as receive } from "@/app/api/shipments/[id]/receive/route";
import { ctx, req, resetDb } from "./helpers";

const later = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

beforeAll(resetDb);
afterAll(() => pool.end());

describe("shipments", () => {
  it("requires a demo user", async () => {
    const r = await list(req("GET", "/api/shipments"), undefined);
    expect(r.status).toBe(401);
    expect(r.headers.get("x-request-id")).toBeTruthy();
  });

  it("dispatcher sees all, customer only their own, driver only their route", async () => {
    const all = await (await list(req("GET", "/api/shipments?pageSize=100", "u-dispatch"), undefined)).json();
    const mine = await (await list(req("GET", "/api/shipments?pageSize=100", "u-customer"), undefined)).json();
    const drv = await (await list(req("GET", "/api/shipments?pageSize=100", "u-driver"), undefined)).json();
    expect(all.total).toBe(23);
    expect(mine.items.every((s: { customer_id: string }) => s.customer_id === "CUS-LAKE")).toBe(true);
    expect(mine.total).toBeLessThan(all.total);
    expect(drv.items.every((s: { vehicle_id: string }) => s.vehicle_id === "VAN-12")).toBe(true);
  });

  it("hides other customers' shipments as not found", async () => {
    const harbor = (await q1<{ id: number }>("SELECT id FROM shipments WHERE customer_id = 'CUS-HARB' LIMIT 1"))!.id;
    const r = await detail(req("GET", `/api/shipments/${harbor}`, "u-customer"), ctx({ id: String(harbor) }));
    expect(r.status).toBe(404);
  });

  it("customer creates an order with coordinates; warehouse receives it", async () => {
    const r = await create(req("POST", "/api/shipments", "u-customer", {
      recipient: "Lakeview Pharmacy #11", address: "2400 N Clark St, Chicago", lat: 41.925, lng: -87.64,
      weightKg: 42, windowStart: later(5), windowEnd: later(7),
    }), undefined);
    expect(r.status).toBe(201);
    const s = await r.json();
    expect(s).toMatchObject({ status: "created", customer_id: "CUS-LAKE", depot_id: "DEP-N" });
    const rec = await receive(req("POST", `/api/shipments/${s.id}/receive`, "u-warehouse"), ctx({ id: String(s.id) }));
    expect((await rec.json()).status).toBe("received");
    const again = await receive(req("POST", `/api/shipments/${s.id}/receive`, "u-warehouse"), ctx({ id: String(s.id) }));
    expect(again.status).toBe(409);
  });

  it("geocodes an address when no coordinates are given", async () => {
    const r = await create(req("POST", "/api/shipments", "u-dispatch", {
      customerId: "CUS-OAK", recipient: "Oak St. Annex", address: "55 E Oak St, Chicago", weightKg: 10, windowStart: later(3), windowEnd: later(4),
    }), undefined);
    expect(r.status).toBe(201);
    const s = await r.json();
    expect(s.lat).toBeGreaterThan(41.8);
  });

  it("returns a safe 503 when the geocoder is down", async () => {
    await pool.query("UPDATE settings SET value = 'down' WHERE key = 'geocode_mode'");
    const r = await create(req("POST", "/api/shipments", "u-dispatch", {
      customerId: "CUS-OAK", recipient: "Oak St. Annex", address: "56 E Oak St, Chicago", weightKg: 10, windowStart: later(3), windowEnd: later(4),
    }), undefined);
    await pool.query("UPDATE settings SET value = 'ok' WHERE key = 'geocode_mode'");
    expect(r.status).toBe(503);
    const b = await r.json();
    expect(b.error.code).toBe("geocoding_unavailable");
    expect(JSON.stringify(b)).not.toMatch(/stack|at .*\.ts/);
  });

  it("validates input", async () => {
    const r = await create(req("POST", "/api/shipments", "u-customer", { recipient: "X", address: "abc", weightKg: -5, windowStart: later(4), windowEnd: later(3) }), undefined);
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe("invalid_input");
    const drv = await create(req("POST", "/api/shipments", "u-driver", {}), undefined);
    expect(drv.status).toBe(403);
  });

  it("the database refuses a skipped status even from raw SQL", async () => {
    const created = (await q1<{ id: number }>("SELECT id FROM shipments WHERE status = 'created' LIMIT 1"))!.id;
    await expect(pool.query("UPDATE shipments SET status = 'delivered' WHERE id = $1", [created])).rejects.toThrow(/invalid status transition/);
  });
});
