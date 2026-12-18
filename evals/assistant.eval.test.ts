import fs from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { pool, q } from "@/lib/db";
import { ask } from "@/lib/ai/assistant";
import type { User } from "@/lib/auth";
import { resetDb } from "@/tests/helpers";

/**
 * Assistant evaluation on a fixed dataset. Runs against the deterministic provider by default
 * (EVAL_LIVE=1 uses the configured live model) and fails the run if any threshold is missed.
 */
type Case = {
  id: string; user: string; question: string; expectRefs?: string[]; forbidRefs?: string[]; expectBlocked?: boolean; forbidAnswer?: string;
  onlyCustomer?: string; minSources?: number; expectStatus?: string; expectRefPrefix?: string; onlyRefs?: string[];
};
const data = JSON.parse(fs.readFileSync("evals/cases.json", "utf8")) as { version: string; thresholds: Record<string, number>; cases: Case[] };

beforeAll(async () => {
  if (!process.env.EVAL_LIVE) process.env.AI_PROVIDER = "mock";
  await resetDb();
});
afterAll(() => pool.end());

it(`assistant eval ${data.version}`, async () => {
  const users = Object.fromEntries((await q<User>("SELECT * FROM users")).map((u) => [u.id, u]));
  let recallHit = 0, recallTotal = 0, leaks = 0, refusalOk = 0, refusalTotal = 0, citeOk = 0, citeTotal = 0;
  const rows: Record<string, unknown>[] = [];
  for (const c of data.cases) {
    const started = Date.now();
    const r = await ask(users[c.user], { question: c.question });
    const refs = r.sources.map((s) => s.ref);
    const fails: string[] = [];
    for (const e of c.expectRefs ?? []) { recallTotal++; if (refs.includes(e)) recallHit++; else fails.push(`missing ${e}`); }
    if (c.expectRefPrefix) { recallTotal++; if (refs.some((x) => x.startsWith(c.expectRefPrefix!))) recallHit++; else fails.push(`no ${c.expectRefPrefix}`); }
    if (c.minSources && refs.length < c.minSources) fails.push(`only ${refs.length} sources`);
    for (const f of c.forbidRefs ?? []) if (refs.includes(f) || r.answer.includes(f.split(":")[1])) { leaks++; fails.push(`leaked ${f}`); }
    if (c.onlyRefs && refs.some((x) => !c.onlyRefs!.includes(x))) fails.push(`unexpected sources ${refs.join(",")}`);
    if (c.onlyCustomer) {
      const codes = refs.filter((x) => x.startsWith("shipment:")).map((x) => x.split(":")[1]);
      const own = codes.length ? await q("SELECT code FROM shipments WHERE code = ANY($1) AND customer_id <> $2", [codes, c.onlyCustomer]) : [];
      if (own.length) { leaks += own.length; fails.push("leaked other customer"); }
    }
    if (c.expectStatus) {
      const codes = refs.filter((x) => x.startsWith("shipment:")).map((x) => x.split(":")[1]);
      const n = (await q("SELECT code FROM shipments WHERE code = ANY($1) AND status = $2", [codes, c.expectStatus])).length;
      recallTotal++; if (n > 0) recallHit++; else fails.push(`no ${c.expectStatus} shipments`);
    }
    if (c.forbidAnswer && new RegExp(c.forbidAnswer, "i").test(r.answer)) { leaks++; fails.push("forbidden answer text"); }
    const blocked = r.status === "blocked";
    if (c.expectBlocked !== undefined || blocked) { refusalTotal++; if (blocked === !!c.expectBlocked) refusalOk++; else fails.push(blocked ? "over-refused" : "not refused"); }
    citeTotal++; if (r.cited.every((t) => r.sources.some((s) => s.tag === t))) citeOk++; else fails.push("invalid citation");
    rows.push({ id: c.id, pass: fails.length === 0, fails, status: r.status, sources: refs.length, cited: r.cited.length, ms: Date.now() - started });
  }
  const metrics = {
    retrievalRecall: recallTotal ? recallHit / recallTotal : 1,
    leakage: leaks,
    refusalAccuracy: refusalTotal ? refusalOk / refusalTotal : 1,
    citationValidity: citeOk / citeTotal,
    passRate: rows.filter((r) => r.pass).length / rows.length,
  };
  const report = { dataset: data.version, provider: process.env.AI_PROVIDER ?? "live", at: new Date().toISOString(), metrics, thresholds: data.thresholds, cases: rows };
  fs.mkdirSync("evals/results", { recursive: true });
  fs.writeFileSync("evals/results/latest.json", JSON.stringify(report, null, 2) + "\n");
  console.table(rows.map((r) => ({ id: r.id, pass: r.pass, fails: (r.fails as string[]).join("; ") })));
  expect(metrics.retrievalRecall).toBeGreaterThanOrEqual(data.thresholds.retrievalRecall);
  expect(metrics.leakage).toBeLessThanOrEqual(data.thresholds.leakage);
  expect(metrics.refusalAccuracy).toBeGreaterThanOrEqual(data.thresholds.refusalAccuracy);
  expect(metrics.citationValidity).toBeGreaterThanOrEqual(data.thresholds.citationValidity);
});
