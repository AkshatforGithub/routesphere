import { z } from "zod";
import { roadKm, type Pt } from "./geo";

/**
 * Route sequencing for one vehicle.
 * 1. Capacity: stops are taken by earliest deadline until the vehicle is full; the rest are returned unassigned.
 * 2. Construction: time-aware nearest neighbour (pick the stop we can be ready to serve soonest, among those
 *    still reachable inside their window; if none is reachable, the earliest deadline goes next and is late).
 * 3. Improvement: 2-opt segment reversal, accepted only if it lowers (late stops, minutes late, km) in that order.
 * Limits: straight-line distance x road factor (no road network or traffic), one vehicle per call, a fixed
 * average speed, and heuristic (not optimal) results; see tests for a brute-force comparison.
 */

export const stopSchema = z.object({
  id: z.union([z.string(), z.number()]),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  weightKg: z.number().positive().max(5000),
  windowStart: z.number(),
  windowEnd: z.number(),
}).refine((s) => s.windowEnd > s.windowStart, { message: "windowEnd must be after windowStart" });

export const planInputSchema = z.object({
  start: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  startTime: z.number(),
  capacityKg: z.number().positive(),
  speedKmh: z.number().min(5).max(120).default(28),
  serviceMin: z.number().min(0).max(60).default(6),
  stops: z.array(stopSchema).max(60),
});

export type Stop = z.infer<typeof stopSchema>;
export type PlanInput = z.input<typeof planInputSchema>;
export type PlannedStop = { id: Stop["id"]; seq: number; arrival: number; departure: number; legKm: number; lateMin: number };
export type Plan = {
  stops: PlannedStop[];
  unassigned: { id: Stop["id"]; reason: "capacity" }[];
  totalKm: number;
  lateStops: number;
  lateMinutes: number;
  loadKg: number;
};

const MIN = 60_000;

function schedule(order: Stop[], start: Pt, startTime: number, speed: number, service: number) {
  let pos: Pt = start, t = startTime, km = 0, late = 0, lateMin = 0;
  const out: PlannedStop[] = [];
  order.forEach((s, i) => {
    const leg = roadKm(pos, s);
    km += leg;
    const arrival = Math.max(t + (leg / speed) * 60 * MIN, s.windowStart);
    const lm = Math.max(0, (arrival - s.windowEnd) / MIN);
    if (lm > 0) { late++; lateMin += lm; }
    t = arrival + service * MIN;
    out.push({ id: s.id, seq: i + 1, arrival, departure: t, legKm: round(leg), lateMin: Math.round(lm) });
    pos = s;
  });
  return { out, km, late, lateMin };
}

const better = (a: { late: number; lateMin: number; km: number }, b: { late: number; lateMin: number; km: number }) =>
  a.late !== b.late ? a.late < b.late : Math.abs(a.lateMin - b.lateMin) > 0.01 ? a.lateMin < b.lateMin : a.km < b.km - 1e-9;

export function planRoute(raw: PlanInput): Plan {
  const inp = planInputSchema.parse(raw);
  const { start, startTime, speedKmh: speed, serviceMin: service } = inp;

  const byDeadline = [...inp.stops].sort((a, b) => a.windowEnd - b.windowEnd);
  const taken: Stop[] = [], unassigned: Plan["unassigned"] = [];
  let load = 0;
  for (const s of byDeadline) {
    if (load + s.weightKg <= inp.capacityKg + 1e-9) { taken.push(s); load += s.weightKg; }
    else unassigned.push({ id: s.id, reason: "capacity" });
  }

  const left = [...taken], order: Stop[] = [];
  let pos: Pt = start, t = startTime;
  while (left.length) {
    let pick = -1, bestReady = Infinity;
    left.forEach((s, i) => {
      const ready = Math.max(t + (roadKm(pos, s) / speed) * 60 * MIN, s.windowStart);
      if (ready <= s.windowEnd && ready < bestReady) { bestReady = ready; pick = i; }
    });
    if (pick < 0) pick = left.reduce((bi, s, i) => (s.windowEnd < left[bi].windowEnd ? i : bi), 0);
    const s = left.splice(pick, 1)[0];
    t = Math.max(t + (roadKm(pos, s) / speed) * 60 * MIN, s.windowStart) + service * MIN;
    pos = s;
    order.push(s);
  }

  let best = order, bestScore = schedule(best, start, startTime, speed, service);
  for (let improved = true, rounds = 0; improved && rounds < 50; rounds++) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) {
      for (let j = i + 1; j < best.length; j++) {
        const cand = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)];
        const sc = schedule(cand, start, startTime, speed, service);
        if (better(sc, bestScore)) { best = cand; bestScore = sc; improved = true; }
      }
    }
  }

  return {
    stops: bestScore.out,
    unassigned,
    totalKm: round(bestScore.km),
    lateStops: bestScore.late,
    lateMinutes: Math.round(bestScore.lateMin),
    loadKg: round(load),
  };
}

/** Used by the benchmark: the same schedule for a fixed order. */
export function evaluateOrder(raw: PlanInput) {
  const inp = planInputSchema.parse(raw);
  const s = schedule(inp.stops, inp.start, inp.startTime, inp.speedKmh, inp.serviceMin);
  return { totalKm: round(s.km), lateStops: s.late, lateMinutes: Math.round(s.lateMin) };
}

const round = (n: number) => Math.round(n * 100) / 100;
