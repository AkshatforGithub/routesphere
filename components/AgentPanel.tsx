"use client";
import { useState } from "react";
import { api, ago, useApi } from "@/lib/client";
import { Badge, Empty, ErrorNote, Panel } from "./ui";

type Run = {
  id: number; status: string; created_at: string; user_name: string; decided_by_name: string | null;
  proposal: { summary: string; actions: { tool: string; args: Record<string, unknown>; why: string }[]; escalations: string[] } | null;
  result: { message?: string; executed?: Record<string, { ok: boolean; error?: string }> } | null;
  steps: { node: string; tool?: string; ok: boolean; note: string }[];
};

const TOOL_LABEL: Record<string, string> = { prioritize_stop: "Move stop next", notify_customer: "Notify customer" };

/** Delay triage agent: run, review the proposal and its trace, approve or reject. */
export default function AgentPanel({ onChange }: { onChange: () => void }) {
  const runs = useApi<Run[]>("/api/ai/agent");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const latest = runs.data?.[0];

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try { await fn(); await runs.reload(); onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Panel
      title="Delay triage agent"
      action={<button type="button" className="btn" disabled={busy || latest?.status === "awaiting_approval"} onClick={() => act(() => api("/api/ai/agent", { method: "POST" }))}>{busy ? "Working…" : "Run triage"}</button>}
    >
      <ErrorNote error={err} />
      {!latest ? <Empty>Finds delayed shipments, tests a re-sequence, and proposes actions for you to approve.</Empty> : (
        <div className="space-y-3 px-5 py-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted">Run {latest.id} · {ago(latest.created_at)}</span>
            <Badge status={latest.status} />
            {latest.decided_by_name && <span className="text-xs text-muted">decided by {latest.decided_by_name}</span>}
          </div>
          {latest.proposal?.summary && <p className="text-dim">{latest.proposal.summary}</p>}
          {latest.result?.message && <p className="text-muted">{latest.result.message}</p>}
          {!!latest.proposal?.actions?.length && (
            <ol className="space-y-2">
              {latest.proposal.actions.map((a, i) => {
                const ex = latest.result?.executed?.[`agent:${latest.id}:${i}`];
                return (
                  <li key={i} className="rounded border border-line px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{TOOL_LABEL[a.tool] ?? a.tool}</span>
                      {ex && <span className={`text-xs ${ex.ok ? "text-leaf" : "text-coral"}`}>{ex.ok ? "done" : `failed: ${ex.error}`}</span>}
                    </div>
                    <p className="mt-1 text-xs text-muted">{a.why}</p>
                  </li>
                );
              })}
            </ol>
          )}
          {!!latest.proposal?.escalations?.length && (
            <ul className="space-y-1 text-xs text-amber">{latest.proposal.escalations.map((e) => <li key={e}>Escalated: {e}</li>)}</ul>
          )}
          {latest.status === "awaiting_approval" && (
            <div className="flex gap-2">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(() => api(`/api/ai/agent/${latest.id}/decision`, { body: { approve: true } }))}>Approve</button>
              <button type="button" className="btn" disabled={busy} onClick={() => act(() => api(`/api/ai/agent/${latest.id}/decision`, { body: { approve: false } }))}>Reject</button>
            </div>
          )}
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">Trace ({latest.steps.length} steps)</summary>
            <ol className="mt-2 space-y-1 font-mono">
              {latest.steps.map((s, i) => <li key={i} className={s.ok ? "" : "text-coral"}>{s.node}{s.tool ? ` → ${s.tool}` : ""}: {s.note}</li>)}
            </ol>
          </details>
        </div>
      )}
    </Panel>
  );
}
