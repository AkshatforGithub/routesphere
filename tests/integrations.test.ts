import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool, q, q1 } from "@/lib/db";
import { POST as check } from "@/app/api/eta/check/route";
import { POST as process } from "@/app/api/notifications/process/route";
import { POST as retry } from "@/app/api/notifications/[id]/retry/route";
import { POST as label } from "@/app/api/shipments/[id]/label/route";
import { POST as complete } from "@/app/api/maintenance/[id]/complete/route";
import { PUT as setSettings } from "@/app/api/settings/route";
import { GET as analytics } from "@/app/api/analytics/route";
import { etaChain } from "@/lib/eta";
import { backoffSeconds } from "@/lib/notifications";
import { ctx, req, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(() => pool.end());

describe("eta and delays", () => {
  it("eta chain waits for windows and accumulates travel", () => {
    const t0 = Date.parse("2026-12-18T10:00:00Z");
    const [a, b] = etaChain({ lat: 41.9, lng: -87.65 }, t0, [
      { lat: 41.91, lng: -87.65, windowStart: t0 },
      { lat: 41.92, lng: -87.65, windowStart: t0 + 3 * 3600_000 },
    ]);
    expect(a).toBeGreaterThan(t0);
    expect(b).toBe(t0 + 3 * 3600_000);
  });

  it("flags late shipments once and queues exactly one notification per window", async () => {
    await pool.query("UPDATE shipments SET window_end = now() - interval '1 minute', window_start = now() - interval '2 hours', delayed = false WHERE route_id = 1 AND status = 'in_transit' AND stop_seq = 4");
    const r1 = await (await check(req("POST", "/x", "u-dispatch"), undefined)).json();
    const r2 = await (await check(req("POST", "/x", "u-dispatch"), undefined)).json();
    expect(r1.newlyDelayed.length).toBeGreaterThanOrEqual(1);
    expect(r2.newlyDelayed).toEqual([]);
    const id = r1.newlyDelayed[0];
    expect((await q1<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE shipment_id = $1 AND idempotency_key LIKE 'delay:%'", [id]))!.n).toBe(1);
    expect((await check(req("POST", "/x", "u-driver"), undefined)).status).toBe(403);
  });
});

describe("notifications", () => {
  it("backoff doubles", () => expect([1, 2, 3].map(backoffSeconds)).toEqual([10, 20, 40]));

  it("sends queued messages when the provider is up", async () => {
    const r = await (await process(req("POST", "/x", "u-dispatch"), undefined)).json();
    expect(r.results.length).toBeGreaterThan(0);
    expect(r.results.every((x: { status: string }) => x.status === "sent")).toBe(true);
  });

  it("retries with backoff during an outage, then goes dead after 4 attempts; admin can requeue", async () => {
    await pool.query("UPDATE settings SET value = 'down' WHERE key = 'notify_mode'");
    const id = (await q1<{ id: number }>(`INSERT INTO notifications (channel, recipient, message, idempotency_key) VALUES ('sms', '+1-312-555-0100', 'test', 'test:outage') RETURNING id`))!.id;
    for (let i = 1; i <= 4; i++) {
      await pool.query("UPDATE notifications SET next_attempt_at = now() WHERE id = $1", [id]);
      await process(req("POST", "/x", "u-admin"), undefined);
      const n = await q1<{ status: string; attempts: number; next_attempt_at: Date }>("SELECT status, attempts, next_attempt_at FROM notifications WHERE id = $1", [id]);
      expect(n!.attempts).toBe(i);
      expect(n!.status).toBe(i < 4 ? "queued" : "dead");
      if (i < 4) expect(+n!.next_attempt_at).toBeGreaterThan(Date.now());
    }
    expect((await retry(req("POST", "/x", "u-dispatch"), ctx({ id: String(id) }))).status).toBe(403);
    await pool.query("UPDATE settings SET value = 'ok' WHERE key = 'notify_mode'");
    expect((await retry(req("POST", "/x", "u-admin"), ctx({ id: String(id) }))).status).toBe(200);
    await process(req("POST", "/x", "u-admin"), undefined);
    expect((await q1<{ status: string }>("SELECT status FROM notifications WHERE id = $1", [id]))!.status).toBe("sent");
    expect((await retry(req("POST", "/x", "u-admin"), ctx({ id: String(id) }))).status).toBe(409);
  });
});

describe("labels", () => {
  it("same idempotency key returns the same label; key is required", async () => {
    const s = (await q1<{ id: number }>("SELECT id FROM shipments WHERE status = 'received' AND depot_id = 'DEP-N' LIMIT 1"))!;
    const call = (key?: string, id = s.id) => {
      const r = req("POST", "/x", "u-warehouse");
      if (key) r.headers.set("idempotency-key", key);
      return label(r, ctx({ id: String(id) }));
    };
    expect((await call()).status).toBe(400);
    const a = await call("label-key-0001");
    const b = await call("label-key-0001");
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect((await b.json()).replayed).toBe(true);
    expect((await q1<{ n: number }>("SELECT count(*)::int AS n FROM labels WHERE shipment_id = $1", [s.id]))!.n).toBe(1);
    const other = (await q1<{ id: number }>("SELECT id FROM shipments WHERE status = 'received' AND depot_id = 'DEP-N' AND id <> $1 LIMIT 1", [s.id]))!;
    expect((await call("label-key-0001", other.id)).status).toBe(409);
  });
});

describe("maintenance and settings", () => {
  it("completing the overdue service returns VAN-15 to dispatchable", async () => {
    const m = (await q1<{ id: number }>("SELECT id FROM maintenance_records WHERE vehicle_id = 'VAN-15' AND completed_at IS NULL"))!;
    const r = await complete(req("POST", "/x", "u-admin", { cost: 410 }), ctx({ id: String(m.id) }));
    expect((await r.json()).service_overdue).toBe(false);
    expect((await complete(req("POST", "/x", "u-admin", {}), ctx({ id: String(m.id) }))).status).toBe(409);
  });

  it("only admins change settings, with validation", async () => {
    expect((await setSettings(req("PUT", "/x", "u-dispatch", { notify_mode: "down" }), undefined)).status).toBe(403);
    expect((await setSettings(req("PUT", "/x", "u-admin", { notify_mode: "broken" }), undefined)).status).toBe(400);
    expect((await setSettings(req("PUT", "/x", "u-admin", { secret: "x" }), undefined)).status).toBe(400);
    const ok = await (await setSettings(req("PUT", "/x", "u-admin", { notify_mode: "flaky" }), undefined)).json();
    expect(ok.notify_mode).toBe("flaky");
  });

  it("analytics summarises the operation", async () => {
    const a = await (await analytics(req("GET", "/x", "u-dispatch"), undefined)).json();
    expect(a.error).toBeUndefined();
    expect(a.kpi.active).toBeGreaterThan(0);
    expect(a.byDepot).toHaveLength(2);
    expect(a.routes.length).toBe(3);
    expect((await analytics(req("GET", "/x", "u-customer"), undefined)).status).toBe(403);
    const rows = await q("SELECT 1");
    expect(rows).toHaveLength(1);
  });
});
