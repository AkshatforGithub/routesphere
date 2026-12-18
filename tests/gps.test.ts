import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, q1 } from "@/lib/db";
import { POST as events } from "@/app/api/gps/events/route";
import { POST as simulate } from "@/app/api/gps/simulate/route";
import { GET as history } from "@/app/api/vehicles/[id]/history/route";
import { GET as track } from "@/app/api/track/[code]/route";
import { ctx, req, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(() => pool.end());

const pos = () => q1<{ lat: number; lng: number; recorded_at: Date }>("SELECT lat, lng, recorded_at FROM vehicle_positions WHERE vehicle_id = 'VAN-12'");
const ev = (id: string, lat: number, lng: number, secondsAgo: number) => ({ eventId: id, vehicleId: "VAN-12", lat, lng, speedKmh: 30, recordedAt: new Date(Date.now() - secondsAgo * 1000).toISOString() });
const post = async (user: string, body: unknown) => (await events(req("POST", "/api/gps/events", user, body), undefined));

describe("gps tracking", () => {
  it("accepts a new point and moves the latest position", async () => {
    const p0 = await pos();
    const r = await post("u-driver", { events: [ev("t-1", p0!.lat + 0.001, p0!.lng, 5)] });
    expect((await r.json()).results[0].outcome).toBe("accepted");
    expect((await pos())!.lat).toBeCloseTo(p0!.lat + 0.001, 5);
  });

  it("ignores a duplicate event id", async () => {
    const p = await pos();
    const r = await (await post("u-driver", { events: [ev("t-1", 41.0, -87.0, 1)] })).json();
    expect(r.results[0].outcome).toBe("duplicate");
    expect((await pos())!.lat).toBe(p!.lat);
    expect((await q1<{ n: number }>("SELECT count(*)::int AS n FROM gps_events WHERE event_id = 't-1'"))!.n).toBe(1);
  });

  it("keeps an out-of-order event in history without moving the position back", async () => {
    const p = await pos();
    const r = await (await post("u-driver", { events: [ev("t-old", p!.lat - 0.002, p!.lng, 300)] })).json();
    expect(r.results[0].outcome).toBe("late");
    expect((await pos())!.lat).toBe(p!.lat);
    expect((await q1<{ outcome: string }>("SELECT outcome FROM gps_events WHERE event_id = 't-old'"))!.outcome).toBe("late");
  });

  it("rejects impossible coordinates, jumps and future timestamps", async () => {
    const p = await pos();
    const r = await (await post("u-driver", {
      events: [
        ev("t-bad1", 95, 10, 2),
        ev("t-bad2", 0, 0, 2),
        ev("t-jump", p!.lat + 1.5, p!.lng, 1), // ~165 km in a few seconds
        ev("t-future", p!.lat, p!.lng, -3600),
      ],
    })).json();
    expect(r.results.map((x: { reason: string }) => x.reason)).toEqual(["out_of_range", "null_island", "impossible_jump", "future_timestamp"]);
    expect((await pos())!.lat).toBe(p!.lat);
  });

  it("a batch that arrives in reverse order still ends on the newest point", async () => {
    const p = await pos();
    const batch = [ev("t-r3", p!.lat + 0.003, p!.lng, 1), ev("t-r2", p!.lat + 0.002, p!.lng, 2), ev("t-r1", p!.lat + 0.001, p!.lng, 3)];
    const r = await (await post("u-dispatch", { events: batch })).json();
    expect(r.summary).toEqual({ accepted: 1, late: 2 });
    expect((await pos())!.lat).toBeCloseTo(p!.lat + 0.003, 5);
  });

  it("drivers can only report their own vehicle; customers cannot report", async () => {
    const r = await post("u-driver", { events: [{ ...ev("t-x", 41.9, -87.6, 1), vehicleId: "TRK-03" }] });
    expect(r.status).toBe(403);
    expect((await post("u-customer", { events: [ev("t-y", 41.9, -87.6, 1)] })).status).toBe(403);
    expect((await post("u-driver", { events: [{ eventId: "", vehicleId: "VAN-12" }] })).status).toBe(400);
  });

  it("location history is dispatcher/admin only and audited", async () => {
    expect((await history(req("GET", "/x", "u-driver"), ctx({ id: "VAN-12" }))).status).toBe(403);
    expect((await history(req("GET", "/x", "u-customer"), ctx({ id: "VAN-12" }))).status).toBe(403);
    const ok = await history(req("GET", "/x", "u-dispatch"), ctx({ id: "VAN-12" }));
    expect((await ok.json()).length).toBeGreaterThan(10);
    expect((await q1<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action = 'location_history.viewed'"))!.n).toBe(1);
  });

  it("simulator moves vehicles and survives injected duplicates, late and bad points", async () => {
    const r = await (await simulate(req("POST", "/x", "u-dispatch", { duplicate: true, outOfOrder: true, badPoint: true }), undefined)).json();
    expect(r.summary.accepted).toBe(2);
    expect(r.summary.duplicate).toBe(2);
    expect(r.summary.late).toBe(2);
    expect(r.summary.rejected).toBe(2);
  });

  it("public tracking shows position only while out for delivery, rounded", async () => {
    const ofd = (await q1<{ tracking_code: string }>("SELECT tracking_code FROM shipments WHERE route_id = 1 AND status = 'out_for_delivery'"))!;
    const later = (await q1<{ tracking_code: string }>("SELECT tracking_code FROM shipments WHERE route_id = 1 AND status = 'in_transit' LIMIT 1"))!;
    const a = await (await track(req("GET", "/x"), ctx({ code: ofd.tracking_code }))).json();
    const b = await (await track(req("GET", "/x"), ctx({ code: later.tracking_code }))).json();
    expect(a.vehicle).not.toBeNull();
    expect(String(a.vehicle.lat).split(".")[1].length).toBeLessThanOrEqual(3);
    expect(b.vehicle).toBeNull();
    expect(b.stopsBefore).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(a)).not.toMatch(/driver|phone|actor/);
    expect((await track(req("GET", "/x"), ctx({ code: "NOPE1234" }))).status).toBe(404);
  });
});
