import { z } from "zod";
import type { Role, User } from "../auth";
import { pool, q, q1, tx } from "../db";
import { etaChain } from "../eta";
import { prioritizeStop } from "../dispatch";
import { forbidden } from "../http";
import { enqueue } from "../notifications";
import { withTimeout } from "../integrations/util";

/**
 * Tool registry for the agent (and the MCP-style adapter). Each tool declares a JSON-schema input, the roles allowed
 * to use it, whether it reads or writes, and a timeout. Write tools only run after a human approves the proposal.
 * No tool accepts SQL, URLs or shell input: arguments are ids and short text, validated before and after.
 */
type Tool<I extends z.ZodType, O extends z.ZodType> = {
  name: string;
  description: string;
  scope: "read" | "write";
  roles: Role[];
  input: I;
  output: O;
  timeoutMs: number;
  run: (u: User, args: z.infer<I>, ctx: { idempotencyKey?: string }) => Promise<z.infer<O>>;
};
const tool = <I extends z.ZodType, O extends z.ZodType>(t: Tool<I, O>) => t;

const delayedRow = z.object({ id: z.number(), code: z.string(), status: z.string(), route_id: z.number().nullable(), vehicle_id: z.string().nullable(), eta: z.string().nullable(), window_end: z.string(), minutes_late: z.number() });

export const tools = {
  get_delayed_shipments: tool({
    name: "get_delayed_shipments",
    description: "List open shipments whose ETA is after their delivery window, worst first.",
    scope: "read", roles: ["dispatcher", "admin"], timeoutMs: 5000,
    input: z.object({ limit: z.number().int().min(1).max(10).default(5) }),
    output: z.array(delayedRow),
    run: async (_u, a) => (await q(
      `SELECT s.id, s.code, s.status, s.route_id, r.vehicle_id, s.eta::text, s.window_end::text,
              round(extract(epoch FROM (s.eta - s.window_end)) / 60)::int AS minutes_late
         FROM shipments s LEFT JOIN routes r ON r.id = s.route_id
        WHERE s.delayed AND s.status IN ('assigned','picked_up','in_transit','out_for_delivery')
        ORDER BY s.eta - s.window_end DESC LIMIT $1`, [a.limit])) as z.infer<typeof delayedRow>[],
  }),

  simulate_prioritize: tool({
    name: "simulate_prioritize",
    description: "What-if: ETAs on the route if this in-transit stop became the next stop. Changes nothing.",
    scope: "read", roles: ["dispatcher", "admin"], timeoutMs: 5000,
    input: z.object({ shipmentId: z.number().int().positive() }),
    output: z.object({ feasible: z.boolean(), targetOnTime: z.boolean(), newlyLate: z.array(z.string()), targetEta: z.string().nullable() }),
    run: async (_u, a) => {
      const s = await q1<{ route_id: number; status: string }>("SELECT route_id, status FROM shipments WHERE id = $1", [a.shipmentId]);
      if (!s || s.status !== "in_transit") return { feasible: false, targetOnTime: false, newlyLate: [], targetEta: null };
      const r = (await q1<{ lat: number; lng: number }>("SELECT COALESCE(p.lat, d.lat) AS lat, COALESCE(p.lng, d.lng) AS lng FROM routes r JOIN depots d ON d.id = r.depot_id LEFT JOIN vehicle_positions p ON p.vehicle_id = r.vehicle_id WHERE r.id = $1", [s.route_id]))!;
      const stops = await q<{ id: number; code: string; status: string; lat: number; lng: number; window_start: Date; window_end: Date; delayed: boolean }>(
        "SELECT id, code, status, lat, lng, window_start, window_end, delayed FROM shipments WHERE route_id = $1 AND status IN ('out_for_delivery','in_transit') ORDER BY stop_seq", [s.route_id]);
      const order = [...stops.filter((x) => x.status === "out_for_delivery"), ...stops.filter((x) => x.id === a.shipmentId), ...stops.filter((x) => x.status === "in_transit" && x.id !== a.shipmentId)];
      const etas = etaChain(r, Date.now(), order.map((x) => ({ lat: x.lat, lng: x.lng, windowStart: +x.window_start })));
      const late = order.map((x, i) => etas[i] > +x.window_end);
      const ti = order.findIndex((x) => x.id === a.shipmentId);
      return {
        feasible: true,
        targetOnTime: !late[ti],
        newlyLate: order.filter((x, i) => late[i] && !x.delayed && x.id !== a.shipmentId).map((x) => x.code),
        targetEta: new Date(etas[ti]).toISOString(),
      };
    },
  }),

  prioritize_stop: tool({
    name: "prioritize_stop",
    description: "Make an in-transit stop the vehicle's next stop. Requires approval.",
    scope: "write", roles: ["dispatcher", "admin"], timeoutMs: 8000,
    input: z.object({ shipmentId: z.number().int().positive() }),
    output: z.object({ routeId: z.number(), order: z.array(z.number()) }),
    run: async (u, a) => tx((c) => prioritizeStop(c, u.id, a.shipmentId)),
  }),

  notify_customer: tool({
    name: "notify_customer",
    description: "Queue a delay message to the shipment's customer. Idempotent per key. Requires approval.",
    scope: "write", roles: ["dispatcher", "admin"], timeoutMs: 5000,
    input: z.object({ shipmentId: z.number().int().positive(), message: z.string().trim().min(10).max(300) }),
    output: z.object({ queued: z.boolean() }),
    run: async (_u, a, ctx) => {
      const s = await q1<{ email: string }>("SELECT c.email FROM shipments s JOIN customers c ON c.id = s.customer_id WHERE s.id = $1", [a.shipmentId]);
      if (!s) return { queued: false };
      const id = await enqueue(pool, { shipmentId: a.shipmentId, channel: "email", recipient: s.email, message: a.message, key: ctx.idempotencyKey ?? `agent-notify:${a.shipmentId}:${a.message.length}` });
      return { queued: id != null };
    },
  }),
};

export type ToolName = keyof typeof tools;

/** Validates input, checks role and scope, enforces the timeout, validates output. */
type Out<N extends ToolName> = z.infer<(typeof tools)[N]["output"]>;
export async function callTool<N extends ToolName>(u: User, name: N, args: unknown, opts?: { allowWrite?: boolean; idempotencyKey?: string }): Promise<Out<N>>;
export async function callTool(u: User, name: string, args: unknown, opts?: { allowWrite?: boolean; idempotencyKey?: string }): Promise<unknown>;
export async function callTool(u: User, name: string, args: unknown, opts: { allowWrite?: boolean; idempotencyKey?: string } = {}) {
  const t = (tools as Record<string, Tool<z.ZodType, z.ZodType>>)[name];
  if (!t) throw forbidden(`Tool ${name} is not on the allowlist`);
  if (!t.roles.includes(u.role)) throw forbidden(`Your role cannot use ${name}`);
  if (t.scope === "write" && !opts.allowWrite) throw forbidden(`${name} changes data and needs an approved proposal`);
  const input = t.input.parse(args);
  const out = await withTimeout(t.run(u, input, { idempotencyKey: opts.idempotencyKey }), t.timeoutMs, name);
  return t.output.parse(out);
}

export function toolCatalog() {
  return Object.values(tools).map((t) => ({
    name: t.name, description: t.description, annotations: { scope: t.scope, roles: t.roles, timeoutMs: t.timeoutMs, readOnlyHint: t.scope === "read" },
    inputSchema: z.toJSONSchema(t.input), outputSchema: z.toJSONSchema(t.output),
  }));
}
