import { describe, expect, it } from "vitest";
import { evaluateOrder, planRoute, type PlanInput } from "@/lib/routing";

const T0 = Date.parse("2026-12-18T09:00:00Z");
const H = 3600_000;
const depot = { lat: 41.94, lng: -87.655 };

function rand(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}
function randomStops(n: number, seed: number, wide = true) {
  const r = rand(seed);
  return Array.from({ length: n }, (_, i) => {
    const ws = T0 + (wide ? 0 : Math.floor(r() * 4) * H);
    return { id: i + 1, lat: depot.lat + (r() - 0.5) * 0.08, lng: depot.lng + (r() - 0.5) * 0.08, weightKg: 20 + Math.round(r() * 80), windowStart: ws, windowEnd: ws + (wide ? 8 * H : 2 * H) };
  });
}
const base = (stops: PlanInput["stops"], capacityKg = 2000): PlanInput => ({ start: depot, startTime: T0, capacityKg, stops });

function permutations<T>(a: T[]): T[][] {
  if (a.length <= 1) return [a];
  return a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));
}

describe("route optimizer", () => {
  it("visits every stop once and respects windows when possible", () => {
    const plan = planRoute(base(randomStops(10, 3, false)));
    expect(plan.stops.map((s) => s.id).sort((a, b) => Number(a) - Number(b))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(plan.lateStops).toBe(0);
    for (let i = 1; i < plan.stops.length; i++) expect(plan.stops[i].arrival).toBeGreaterThan(plan.stops[i - 1].arrival);
  });

  it("puts overflow weight in unassigned instead of overloading", () => {
    const stops = randomStops(6, 5).map((s) => ({ ...s, weightKg: 300 }));
    const plan = planRoute(base(stops, 1000));
    expect(plan.loadKg).toBeLessThanOrEqual(1000);
    expect(plan.stops).toHaveLength(3);
    expect(plan.unassigned).toHaveLength(3);
    expect(plan.unassigned.every((u) => u.reason === "capacity")).toBe(true);
  });

  it("serves a tight early window before a nearer stop with a late window", () => {
    const near = { id: "near", lat: depot.lat + 0.002, lng: depot.lng, weightKg: 10, windowStart: T0 + 3 * H, windowEnd: T0 + 5 * H };
    const urgent = { id: "urgent", lat: depot.lat + 0.05, lng: depot.lng, weightKg: 10, windowStart: T0, windowEnd: T0 + 0.5 * H };
    const plan = planRoute(base([near, urgent]));
    expect(plan.stops[0].id).toBe("urgent");
    expect(plan.lateStops).toBe(0);
  });

  it("reports late stops when a window cannot be met", () => {
    const far = { id: "far", lat: depot.lat + 0.6, lng: depot.lng, weightKg: 10, windowStart: T0, windowEnd: T0 + 10 * 60_000 };
    const plan = planRoute(base([far]));
    expect(plan.lateStops).toBe(1);
    expect(plan.stops[0].lateMin).toBeGreaterThan(0);
  });

  it("rejects invalid input", () => {
    expect(() => planRoute({ ...base([]), capacityKg: -1 })).toThrow();
    expect(() => planRoute(base([{ id: 1, lat: 200, lng: 0, weightKg: 1, windowStart: T0, windowEnd: T0 + H }]))).toThrow();
    expect(() => planRoute(base([{ id: 1, lat: 1, lng: 0, weightKg: 1, windowStart: T0 + H, windowEnd: T0 }]))).toThrow();
  });

  it("handles an empty stop list", () => {
    expect(planRoute(base([]))).toMatchObject({ stops: [], totalKm: 0, lateStops: 0 });
  });

  it("benchmark: beats input order and stays within 10% of brute-force optimum on small sets", () => {
    const rows: string[] = [];
    for (const seed of [11, 23, 37, 41, 59]) {
      const stops = randomStops(7, seed);
      const plan = planRoute(base(stops));
      const naive = evaluateOrder(base(stops));
      const optimum = Math.min(...permutations(stops).map((p) => evaluateOrder(base(p)).totalKm));
      expect(plan.totalKm).toBeLessThanOrEqual(naive.totalKm);
      expect(plan.totalKm).toBeLessThanOrEqual(optimum * 1.1);
      rows.push(`seed ${seed}: naive ${naive.totalKm} km, plan ${plan.totalKm} km, optimum ${optimum.toFixed(2)} km`);
    }
    const t = performance.now();
    planRoute(base(randomStops(40, 99)));
    rows.push(`40 stops planned in ${(performance.now() - t).toFixed(0)} ms`);
    console.log(rows.join("\n"));
  });
});
