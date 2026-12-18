import type { User } from "../auth";
import { q } from "../db";
import { visibility } from "../shipments";
import { redact } from "./guard";

export type Source = { tag: string; ref: string; label: string; text: string };

const fmt = (d: string | Date | null) => (d ? new Date(d).toISOString().slice(11, 16) + " UTC" : "n/a");

/**
 * Role-scoped retrieval over live records. Every query goes through the same visibility rule as the
 * shipments API, so the assistant can never cite something the user could not open themselves.
 */
export async function retrieve(u: User, question: string): Promise<Source[]> {
  const out: Source[] = [];
  const seen = new Set<string>();
  const push = (ref: string, label: string, text: string) => {
    if (seen.has(ref) || out.length >= 12) return;
    seen.add(ref);
    out.push({ tag: `S${out.length + 1}`, ref, label, text: redact(text) });
  };
  const shipmentText = (s: Record<string, unknown>) =>
    `${s.code} for ${s.recipient}: status ${s.status}${s.delayed ? " (DELAYED)" : ""}, window ${fmt(s.window_start as string)}-${fmt(s.window_end as string)}, ETA ${fmt(s.eta as string)}` +
    `${s.vehicle_id ? `, vehicle ${s.vehicle_id} stop ${s.stop_seq}` : ""}, ${s.weight_kg} kg${s.notes ? `, notes <untrusted>${String(s.notes).slice(0, 200)}</untrusted>` : ""}`;
  const sq = async (where: string, args: unknown[], limit = 6) => {
    // visibility params come first ($1..), then the extra args
    const vv = visibility(u, 1);
    let i = vv.params.length;
    const w = where.replace(/\?/g, () => `$${++i}`);
    return q(`SELECT s.*, r.vehicle_id FROM shipments s LEFT JOIN routes r ON r.id = s.route_id WHERE ${vv.sql} AND ${w} ORDER BY s.window_end LIMIT ${limit}`, [...vv.params, ...args]);
  };

  const codes = [...new Set((question.toUpperCase().match(/SHP-\d{4,6}/g) ?? []))];
  if (codes.length) for (const s of await sq("s.code = ANY(?)", [codes])) push(`shipment:${s.code}`, s.code, shipmentText(s));

  const vehicles = [...new Set(question.toUpperCase().match(/\b(VAN|TRK)-\d{2}\b/g) ?? [])];
  if (vehicles.length && u.role !== "customer") {
    const scope = u.role === "driver" ? "AND r.driver_id = $2" : "";
    for (const vid of vehicles) {
      const rows = await q(
        `SELECT v.id, v.status, v.capacity_kg, v.service_due, v.service_due < current_date AS overdue, r.id AS route_id, r.status AS route_status,
                (SELECT count(*) FROM shipments s WHERE s.route_id = r.id AND s.status IN ('in_transit','out_for_delivery','assigned','picked_up')) AS open_stops
           FROM vehicles v LEFT JOIN routes r ON r.vehicle_id = v.id AND r.status <> 'completed' WHERE v.id = $1 ${scope}`,
        u.role === "driver" ? [vid, u.driver_id] : [vid]);
      for (const x of rows)
        push(`vehicle:${x.id}`, x.id, `${x.id}: ${x.status}, capacity ${x.capacity_kg} kg, service due ${String(x.service_due).slice(0, 10)}${x.overdue ? " (OVERDUE)" : ""}` +
          `${x.route_id ? `, route ${x.route_id} ${x.route_status} with ${x.open_stops} open stops` : ", no open route"}`);
      for (const s of await sq("r.vehicle_id = ? AND s.status IN ('in_transit','out_for_delivery','assigned','picked_up')", [vid], 6)) push(`shipment:${s.code}`, s.code, shipmentText(s));
    }
  }

  const ql = question.toLowerCase();
  if (/(delay|late|behind|miss)/.test(ql)) {
    for (const s of await sq("s.delayed AND s.status NOT IN ('delivered','cancelled')", [], 6)) push(`shipment:${s.code}`, s.code, shipmentText(s));
  }
  if (/(unassigned|waiting|queue|dispatch|pending|received)/.test(ql)) {
    for (const s of await sq("s.status = 'received'", [], 6)) push(`shipment:${s.code}`, s.code, shipmentText(s));
  }
  if (/(my|our) (shipment|order|deliver)|where is|track|status/.test(ql) && u.role === "customer") {
    for (const s of await sq("s.status NOT IN ('cancelled')", [], 6)) push(`shipment:${s.code}`, s.code, shipmentText(s));
  }
  if (/(maintenance|service|repair|overdue|vehicle|fleet)/.test(ql) && ["dispatcher", "admin"].includes(u.role)) {
    for (const x of await q(`SELECT v.id, v.status, v.service_due, v.service_due < current_date AS overdue,
                                    (SELECT string_agg(kind || ' ' || to_char(scheduled_for, 'YYYY-MM-DD'), ', ') FROM maintenance_records m WHERE m.vehicle_id = v.id AND m.completed_at IS NULL) AS open_work
                               FROM vehicles v WHERE v.status <> 'active' OR v.service_due < current_date + 14 ORDER BY v.service_due`))
      push(`vehicle:${x.id}`, x.id, `${x.id}: ${x.status}, service due ${new Date(x.service_due).toISOString().slice(0, 10)}${x.overdue ? " (OVERDUE)" : ""}${x.open_work ? `, open work: ${x.open_work}` : ""}`);
  }
  if (/(notification|message|sms|email|alert)/.test(ql) && ["dispatcher", "admin"].includes(u.role)) {
    for (const n of await q("SELECT n.id, n.status, n.attempts, n.last_error, s.code FROM notifications n LEFT JOIN shipments s ON s.id = n.shipment_id WHERE n.status <> 'sent' ORDER BY n.id DESC LIMIT 4"))
      push(`notification:${n.id}`, `Notification ${n.id}`, `Notification ${n.id} for ${n.code ?? "n/a"}: ${n.status} after ${n.attempts} attempts${n.last_error ? `, last error ${n.last_error}` : ""}`);
  }
  if (!out.length || /(summary|overview|today|how many|count)/.test(ql)) {
    const vv = visibility(u, 1);
    const rows = await q(`SELECT s.status, count(*)::int AS n, count(*) FILTER (WHERE s.delayed)::int AS delayed FROM shipments s WHERE ${vv.sql} GROUP BY s.status ORDER BY s.status`, vv.params);
    if (rows.length) push("summary:status", "Status summary", "Shipments you can see by status: " + rows.map((r) => `${r.status} ${r.n}${r.delayed ? ` (${r.delayed} delayed)` : ""}`).join(", "));
  }
  return out;
}
