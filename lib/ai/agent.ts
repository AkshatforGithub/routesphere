import type { User } from "../auth";
import { requireRole } from "../auth";
import { pool, q1 } from "../db";
import { conflict, notFound } from "../http";
import { getProvider } from "./provider";
import { callTool, type ToolName } from "./tools";

/**
 * Delay-triage agent. An explicit state machine, not a free-form chat loop:
 *   load -> analyze -> propose -> [awaiting_approval] -> execute -> completed
 * with failure and escalation paths. Every node checkpoints the run row, so a crash or restart resumes from the
 * last saved state. Write actions run only after a dispatcher approves, each under its own idempotency key.
 */
export type Action = { tool: ToolName; args: Record<string, unknown>; why: string };
type State = {
  node: "load" | "analyze" | "propose" | "execute" | "done";
  delayed?: { id: number; code: string; status: string; minutes_late: number; eta: string | null }[];
  actions?: Action[];
  escalations?: string[];
  summary?: string;
  executed?: Record<string, unknown>;
};
type Step = { node: string; tool?: string; ok: boolean; note: string; at: string };

export const MAX_STEPS = 12;
const MAX_SHIPMENTS = 5;

async function save(id: number, patch: { status?: string; state?: State; step?: Step; proposal?: unknown; result?: unknown }) {
  await pool.query(
    `UPDATE agent_runs SET status = COALESCE($2, status), state = COALESCE($3, state),
            steps = CASE WHEN $4::jsonb IS NULL THEN steps ELSE steps || $4::jsonb END,
            proposal = COALESCE($5, proposal), result = COALESCE($6, result), updated_at = now() WHERE id = $1`,
    [id, patch.status ?? null, patch.state ? JSON.stringify(patch.state) : null, patch.step ? JSON.stringify([patch.step]) : null,
      patch.proposal ? JSON.stringify(patch.proposal) : null, patch.result ? JSON.stringify(patch.result) : null]);
}
const step = (node: string, ok: boolean, note: string, tool?: string): Step => ({ node, tool, ok, note, at: new Date().toISOString() });
const hhmm = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(11, 16) + " UTC" : "soon");

export async function startRun(u: User) {
  requireRole(u, "dispatcher", "admin");
  const open = await q1<{ id: number }>("SELECT id FROM agent_runs WHERE status IN ('running','awaiting_approval') ORDER BY id DESC LIMIT 1");
  if (open) throw conflict(`Run ${open.id} is still open; approve or reject it first`);
  const run = (await q1<{ id: number }>("INSERT INTO agent_runs (user_id, status, state) VALUES ($1, 'running', $2) RETURNING id", [u.id, JSON.stringify({ node: "load" })]))!;
  return advance(u, run.id);
}

/** Runs nodes until the run needs a human, finishes or fails. Safe to call again after a crash. */
export async function advance(u: User, id: number) {
  let steps = 0;
  for (;;) {
    const run = await q1<{ status: string; state: State; steps: Step[] }>("SELECT status, state, steps FROM agent_runs WHERE id = $1", [id]);
    if (!run) throw notFound("Agent run");
    if (run.status !== "running") return getRun(id);
    if (run.steps.length + steps > MAX_STEPS) {
      await save(id, { status: "failed", step: step(run.state.node, false, "step budget exhausted; escalated to dispatcher") });
      return getRun(id);
    }
    steps++;
    const s = run.state;
    try {
      if (s.node === "load") {
        const delayed = await callTool(u, "get_delayed_shipments", { limit: MAX_SHIPMENTS });
        if (!delayed.length) {
          await save(id, { status: "completed", state: { ...s, node: "done", delayed: [] }, step: step("load", true, "no delayed shipments", "get_delayed_shipments"), result: { message: "Nothing is delayed right now." } });
          continue;
        }
        await save(id, { state: { node: "analyze", delayed }, step: step("load", true, `${delayed.length} delayed shipment(s)`, "get_delayed_shipments") });
      } else if (s.node === "analyze") {
        const actions: Action[] = [], escalations: string[] = [];
        for (const d of s.delayed ?? []) {
          if (d.minutes_late > 120) { escalations.push(`${d.code} is ${d.minutes_late} min late: consider a manual reassignment`); continue; }
          if (d.status === "in_transit") {
            const sim = await callTool(u, "simulate_prioritize", { shipmentId: d.id });
            await save(id, { step: step("analyze", true, `${d.code}: next-stop what-if on time=${sim.targetOnTime}, newly late=${sim.newlyLate.length}`, "simulate_prioritize") });
            if (sim.feasible && sim.targetOnTime && sim.newlyLate.length === 0) {
              actions.push({ tool: "prioritize_stop", args: { shipmentId: d.id }, why: `Moving ${d.code} next brings it inside its window (new ETA ${hhmm(sim.targetEta)}) without making other stops late.` });
              continue;
            }
          }
          actions.push({ tool: "notify_customer", args: { shipmentId: d.id, message: `Your shipment ${d.code} is running about ${Math.max(d.minutes_late, 5)} minutes late. New estimated arrival: ${hhmm(d.eta)}.` }, why: `${d.code} cannot be brought back inside its window, so the customer should hear about it.` });
        }
        await save(id, { state: { ...s, node: "propose", actions, escalations }, step: step("analyze", true, `${actions.length} action(s), ${escalations.length} escalation(s)`) });
      } else if (s.node === "propose") {
        const summary = await summarize(s);
        await save(id, {
          status: s.actions?.length ? "awaiting_approval" : "completed",
          state: { ...s, summary, node: s.actions?.length ? "execute" : "done" },
          proposal: { actions: s.actions, escalations: s.escalations, summary },
          step: step("propose", true, s.actions?.length ? "waiting for dispatcher approval" : "only escalations; nothing to execute"),
          ...(s.actions?.length ? {} : { result: { escalations: s.escalations } }),
        });
      } else {
        return getRun(id);
      }
    } catch (e) {
      await save(id, { status: "failed", step: step(s.node, false, `failed safely: ${(e as Error).message?.slice(0, 200)}`) });
      return getRun(id);
    }
  }
}

/** Short plain-language summary; the model writes it when available, a template otherwise. */
async function summarize(s: State) {
  const lines = [...(s.actions ?? []).map((a) => `${a.tool}: ${a.why}`), ...(s.escalations ?? [])];
  const template = lines.length ? `Proposed ${s.actions?.length ?? 0} action(s) for ${s.delayed?.length ?? 0} delayed shipment(s).` : "No actions needed.";
  if (process.env.AI_PROVIDER === "mock" || !process.env.GROQ_API_KEY) return template;
  try {
    const r = getProvider().stream({ system: "Summarise the dispatcher proposal in two sentences. Do not add facts.", prompt: lines.join("\n"), maxTokens: 300 });
    let text = "";
    for await (const c of r.chunks) text += c;
    return text.trim().slice(0, 400) || template;
  } catch {
    return template;
  }
}

/** Human decision. Approval executes each action once; re-approving or retrying never repeats an executed action. */
export async function decide(u: User, id: number, approve: boolean) {
  requireRole(u, "dispatcher", "admin");
  const c = await pool.connect();
  let run: { status: string; state: State } | undefined;
  try {
    await c.query("BEGIN");
    run = (await c.query("SELECT status, state FROM agent_runs WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!run) throw notFound("Agent run");
    if (run.status !== "awaiting_approval") throw conflict(`Run is ${run.status}, not awaiting approval`);
    await c.query("UPDATE agent_runs SET status = $2, decided_by = $3, decided_at = now(), updated_at = now() WHERE id = $1", [id, approve ? "running" : "rejected", u.id]);
    await c.query("INSERT INTO audit_log (actor, action, entity, entity_id, detail) VALUES ($1, $2, 'agent_run', $3, $4)",
      [u.id, approve ? "agent.approved" : "agent.rejected", String(id), JSON.stringify({ actions: run.state.actions })]);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  if (!approve) return getRun(id);
  return execute(u, id);
}

async function execute(u: User, id: number) {
  const run = (await q1<{ state: State }>("SELECT state FROM agent_runs WHERE id = $1", [id]))!;
  const executed: Record<string, unknown> = { ...(run.state.executed ?? {}) };
  let failed = 0;
  for (const [i, a] of (run.state.actions ?? []).entries()) {
    const key = `agent:${id}:${i}`;
    if (executed[key]) continue;
    try {
      executed[key] = { ok: true, out: await callTool(u, a.tool, a.args, { allowWrite: true, idempotencyKey: key }) };
      await save(id, { state: { ...run.state, executed }, step: step("execute", true, `${a.tool} done`, a.tool) });
    } catch (e) {
      failed++;
      executed[key] = { ok: false, error: (e as Error).message?.slice(0, 200) };
      await save(id, { state: { ...run.state, executed }, step: step("execute", false, `${a.tool} failed: ${(e as Error).message?.slice(0, 120)}`, a.tool) });
    }
  }
  await save(id, { status: failed ? "failed" : "completed", state: { ...run.state, executed, node: "done" }, result: { executed, escalations: run.state.escalations } });
  return getRun(id);
}

export async function getRun(id: number) {
  return q1(`SELECT a.*, u.name AS user_name, d.name AS decided_by_name FROM agent_runs a JOIN users u ON u.id = a.user_id
             LEFT JOIN users d ON d.id = a.decided_by WHERE a.id = $1`, [id]);
}
