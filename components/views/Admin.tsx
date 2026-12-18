"use client";
import { useState } from "react";
import AgentPanel from "../AgentPanel";
import { Badge, Empty, ErrorNote, Kpi, Mono, Panel, Toast } from "../ui";
import { ago, api, useApi } from "@/lib/client";

type Settings = Record<string, string>;
type Notif = { id: number; channel: string; recipient: string; status: string; attempts: number; last_error: string | null; shipment_code: string | null; next_attempt_at: string; idempotency_key: string };
type AiStats = {
  stats: { calls: number; avg_ms: number | null; p95_ms: number | null; tokens_in: number; tokens_out: number; fallbacks: number; blocked: number; errors: number };
  recent: { id: number; correlation_id: string; user_id: string; prompt_version: string; provider: string; status: string; latency_ms: number; tokens_in: number | null; tokens_out: number | null; source_count: number; created_at: string }[];
  feedback: { total: number; helpful: number };
};
type Audit = { id: number; actor: string; action: string; entity: string; entity_id: string; at: string };

const OPTIONS: Record<string, { label: string; values: string[]; help: string }> = {
  notify_mode: { label: "Notification provider", values: ["ok", "flaky", "down"], help: "Inject outages to see retries, backoff and dead letters." },
  geocode_mode: { label: "Geocoder", values: ["ok", "down"], help: "When down, orders need coordinates or retry later." },
  ai_enabled: { label: "AI assistant", values: ["true", "false"], help: "Kill switch: every workflow keeps working without it." },
  assistant_prompt: { label: "Assistant prompt version", values: ["ops-assistant@v2", "ops-assistant@v1"], help: "Pin or roll back the reviewed prompt." },
};

export default function Admin() {
  const settings = useApi<Settings>("/api/settings");
  const notifs = useApi<Notif[]>("/api/notifications", 15000);
  const ai = useApi<AiStats>("/api/ai/requests", 20000);
  const audit = useApi<Audit[]>("/api/audit", 20000);
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const act = async (fn: () => Promise<unknown>, ok: string, after: () => void) => {
    try { await fn(); setToast({ msg: ok, kind: "ok" }); after(); audit.reload(); } catch (e) { setToast({ msg: (e as Error).message, kind: "err" }); }
  };
  const s = ai.data?.stats;
  const dead = (notifs.data ?? []).filter((n) => n.status === "dead").length;
  const queued = (notifs.data ?? []).filter((n) => n.status === "queued").length;

  return (
    <div className="flex-1">
      <section className="grid grid-cols-2 gap-px border-b border-line bg-line lg:grid-cols-4">
        <Kpi label="Queued messages" value={queued} />
        <Kpi label="Dead messages" value={dead} tone={dead ? "#ff6b5e" : undefined} />
        <Kpi label="AI calls (24h)" value={s?.calls ?? "—"} />
        <Kpi label="AI fallbacks" value={s ? `${s.fallbacks}` : "—"} tone={s?.fallbacks ? "#f5a524" : undefined} />
      </section>
      <main className="mx-auto grid max-w-[1400px] gap-4 p-4 sm:p-6 lg:grid-cols-2">
        <Panel title="Integrations and AI controls">
          <ErrorNote error={settings.error} />
          <div className="divide-y divide-soft">
            {Object.entries(OPTIONS).map(([key, o]) => (
              <div key={key} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-48 flex-1">
                  <div className="text-sm">{o.label}</div>
                  <div className="text-xs text-muted">{o.help}</div>
                </div>
                <div className="flex gap-1" role="radiogroup" aria-label={o.label}>
                  {o.values.map((v) => (
                    <button key={v} type="button" role="radio" aria-checked={settings.data?.[key] === v}
                      className={`btn min-h-0 px-2.5 py-1 text-xs ${settings.data?.[key] === v ? (v === "down" || v === "false" ? "border-coral text-coral" : v === "flaky" ? "border-amber text-amber" : "border-teal text-teal") : ""}`}
                      onClick={() => act(() => api("/api/settings", { method: "PUT", body: { [key]: v } }), `${o.label}: ${v}`, settings.reload)}>
                      {v.replace("ops-assistant@", "")}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Notification queue" action={<button type="button" className="btn" onClick={() => act(async () => {
          const r = await api<{ results: { status: string }[] }>("/api/notifications/process", { method: "POST" });
          setToast({ msg: `Processed ${r.results.length}: ${r.results.map((x) => x.status).join(", ") || "nothing due"}`, kind: "ok" });
        }, "", notifs.reload)}>Process queue</button>}>
          <ErrorNote error={notifs.error} />
          <ul className="max-h-[340px] overflow-y-auto">
            {(notifs.data ?? []).slice(0, 25).map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-2 border-b border-soft px-5 py-2.5 text-sm">
                <Mono className="w-10 text-xs text-muted">#{n.id}</Mono>
                <span className="w-12 text-xs uppercase text-muted">{n.channel}</span>
                <Mono className="text-xs">{n.shipment_code ?? "—"}</Mono>
                <span className="min-w-0 flex-1 truncate text-xs text-muted">{n.last_error ?? n.idempotency_key}</span>
                <span className="text-xs text-muted">{n.attempts}×</span>
                <Badge status={n.status} />
                {n.status === "dead" && <button type="button" className="btn min-h-0 px-2 py-1 text-xs" onClick={() => act(() => api(`/api/notifications/${n.id}/retry`, { method: "POST" }), `#${n.id} requeued`, notifs.reload)}>Requeue</button>}
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="AI observability (24h)">
          <ErrorNote error={ai.error} />
          {s && (
            <div className="grid grid-cols-3 gap-px bg-line text-sm sm:grid-cols-6">
              {[["Avg", `${s.avg_ms ?? 0} ms`], ["p95", `${s.p95_ms ?? 0} ms`], ["Tokens in", s.tokens_in], ["Tokens out", s.tokens_out], ["Blocked", s.blocked], ["Helpful", `${ai.data!.feedback.helpful}/${ai.data!.feedback.total}`]].map(([l, v]) => (
                <div key={String(l)} className="bg-panel px-3 py-2"><div className="text-xs text-muted">{l}</div><div className="font-mono">{v}</div></div>
              ))}
            </div>
          )}
          {!ai.data?.recent.length ? <Empty>No assistant calls yet.</Empty> : (
            <div className="max-h-[300px] overflow-auto">
              <table className="w-full min-w-[520px] text-xs">
                <thead><tr className="text-left text-muted"><th className="px-5 py-2 font-normal">When</th><th className="font-normal">User</th><th className="font-normal">Prompt</th><th className="font-normal">Provider</th><th className="font-normal">Status</th><th className="font-normal">ms</th><th className="px-5 font-normal">Correlation</th></tr></thead>
                <tbody>
                  {ai.data.recent.map((r) => (
                    <tr key={r.id} className="border-t border-soft">
                      <td className="px-5 py-1.5 text-muted">{ago(r.created_at)}</td><td>{r.user_id}</td><td className="font-mono">{r.prompt_version.replace("ops-assistant@", "")}</td>
                      <td>{r.provider}</td><td className={r.status === "ok" ? "text-leaf" : r.status === "blocked" ? "text-coral" : "text-amber"}>{r.status}</td>
                      <td className="font-mono">{r.latency_ms}</td><td className="px-5 font-mono text-muted">{r.correlation_id.slice(0, 8)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <AgentPanel onChange={() => { notifs.reload(); audit.reload(); }} />

        <Panel title="Audit log" className="lg:col-span-2">
          <ul className="max-h-[260px] overflow-y-auto font-mono text-xs">
            {(audit.data ?? []).map((a) => (
              <li key={a.id} className="flex gap-3 border-b border-soft px-5 py-1.5">
                <span className="w-16 text-muted">{ago(a.at)}</span><span className="w-24">{a.actor}</span><span className="flex-1 text-dim">{a.action}</span><span className="text-muted">{a.entity} {a.entity_id}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </main>
      {toast?.msg && <Toast msg={toast.msg} kind={toast.kind} onClose={() => setToast(null)} />}
    </div>
  );
}
