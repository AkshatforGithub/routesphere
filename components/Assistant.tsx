"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { api, getDemoUser } from "@/lib/client";

type Src = { tag: string; ref: string; label: string };
type Msg = {
  role: "user" | "assistant"; text: string; sources?: Src[]; cited?: string[]; status?: string; aiRequestId?: number;
  meta?: string; error?: string; feedback?: "up" | "down" | "sent";
};

const SUGGEST: Record<string, string[]> = {
  dispatcher: ["Which shipments are delayed?", "What is waiting for dispatch?", "Is VAN-15 ok to dispatch?"],
  admin: ["Any failed notifications?", "Which vehicles are overdue for service?", "Give me today's summary"],
  driver: ["What is left on my route?", "What's on VAN-12 today?"],
  warehouse: ["What is waiting for dispatch?", "Give me today's summary"],
  customer: ["Where are my shipments?", "Is anything running late?"],
};

/** Streaming assistant drawer: sources, cancel, history, feedback with correction. Optional: the app works without it. */
export default function Assistant({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  const role = getDemoUser()?.role ?? "dispatcher";

  const patchLast = (p: Partial<Msg>) => setMsgs((m) => [...m.slice(0, -1), { ...m[m.length - 1], ...p }]);

  async function send(q: string) {
    if (!q.trim() || busy) return;
    const history = msgs.filter((m) => !m.error).slice(-6).map((m) => ({ role: m.role, content: m.text }));
    setMsgs((m) => [...m, { role: "user", text: q }, { role: "assistant", text: "" }]);
    setInput("");
    setBusy(true);
    ctrl.current = new AbortController();
    try {
      const res = await fetch("/api/ai/ask", {
        method: "POST", signal: ctrl.current.signal,
        headers: { "content-type": "application/json", "x-demo-user": getDemoUser()?.id ?? "" },
        body: JSON.stringify({ question: q, history }),
      });
      if (!res.ok || !res.body) {
        const e = await res.json().catch(() => ({}));
        patchLast({ error: e?.error?.message ?? "The assistant is unavailable right now." });
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "", text = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const l of lines) {
          if (!l.trim()) continue;
          const e = JSON.parse(l);
          if (e.type === "meta") patchLast({ sources: e.sources, meta: `${e.provider} · ${e.promptVersion}` });
          else if (e.type === "delta") { text += e.text; patchLast({ text }); }
          else if (e.type === "done") patchLast({ text: e.answer, cited: e.cited, status: e.status, aiRequestId: e.aiRequestId });
          else if (e.type === "error") patchLast({ error: e.message });
        }
      }
    } catch (e) {
      if ((e as Error).name === "AbortError") patchLast({ status: "cancelled" });
      else patchLast({ error: "Connection lost. Try again." });
    } finally {
      setBusy(false);
      ctrl.current = null;
    }
  }

  async function rate(i: number, helpful: boolean, correction?: string) {
    const m = msgs[i];
    if (!m.aiRequestId) return;
    await api("/api/ai/feedback", { body: { aiRequestId: m.aiRequestId, helpful, correction } }).catch(() => {});
    setMsgs((all) => all.map((x, j) => (j === i ? { ...x, feedback: correction != null || helpful ? "sent" : "down" } : x)));
  }

  if (!open) return null;
  return (
    <aside className="fixed inset-y-0 right-0 z-[1100] flex w-full max-w-[420px] flex-col border-l border-line bg-panel shadow-2xl" aria-label="Assistant">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <div>
          <h2 className="text-[15px] font-semibold">Ops assistant</h2>
          <p className="text-xs text-muted">Answers from records you can access. Suggestions only.</p>
        </div>
        <button type="button" className="btn" onClick={onClose} aria-label="Close assistant">✕</button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4" aria-live="polite">
        {!msgs.length && (
          <div className="space-y-2">
            <p className="text-sm text-muted">Try:</p>
            {(SUGGEST[role] ?? SUGGEST.dispatcher).map((s) => (
              <button key={s} type="button" className="btn w-full justify-start text-left" onClick={() => send(s)}>{s}</button>
            ))}
          </div>
        )}
        {msgs.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-8 rounded-md bg-raised px-3 py-2 text-sm">{m.text}</div>
          ) : (
            <div key={i} className="space-y-2">
              {m.error ? (
                <p role="alert" className="rounded border border-coral/60 px-3 py-2 text-sm text-coral">{m.error}</p>
              ) : (
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-fg">
                  {m.text || <span className="text-muted">Looking at the records…</span>}
                </div>
              )}
              {m.status === "fallback" && <p className="text-xs text-amber">AI service unavailable: showing matching records.</p>}
              {m.status === "cancelled" && <p className="text-xs text-muted">Stopped.</p>}
              {!!m.sources?.length && (
                <details className="rounded border border-line px-3 py-2 text-xs" open={!!m.cited?.length}>
                  <summary className="cursor-pointer text-muted">Sources ({m.sources.length}){m.meta ? ` · ${m.meta}` : ""}</summary>
                  <ul className="mt-2 space-y-1">
                    {m.sources.map((s) => (
                      <li key={s.tag} className={m.cited?.includes(s.tag) ? "text-fg" : "text-muted"}>
                        <span className="font-mono text-teal">[{s.tag}]</span>{" "}
                        {s.ref.startsWith("shipment:") ? <Link className="underline" href={`/app/shipments?q=${s.label}`}>{s.label}</Link> : s.label}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {m.aiRequestId && m.status !== "blocked" && (
                m.feedback === "sent" ? <p className="text-xs text-muted">Thanks for the feedback.</p> :
                m.feedback === "down" ? (
                  <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); rate(i, false, String(new FormData(e.currentTarget).get("c") ?? "")); }}>
                    <label className="sr-only" htmlFor={`c-${i}`}>Correction</label>
                    <input id={`c-${i}`} name="c" className="input" placeholder="What is the correct answer?" maxLength={1000} />
                    <button className="btn">Send</button>
                  </form>
                ) : (
                  <div className="flex gap-2 text-xs">
                    <button type="button" className="btn min-h-0 px-2 py-1" onClick={() => rate(i, true)} aria-label="Helpful">Helpful</button>
                    <button type="button" className="btn min-h-0 px-2 py-1" onClick={() => setMsgs((all) => all.map((x, j) => (j === i ? { ...x, feedback: "down" } : x)))} aria-label="Not helpful">Correct it</button>
                  </div>
                )
              )}
            </div>
          ),
        )}
      </div>
      <form className="flex gap-2 border-t border-line p-4" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <label htmlFor="ask" className="sr-only">Ask the assistant</label>
        <input id="ask" className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about shipments, routes, fleet…" maxLength={500} />
        {busy ? (
          <button type="button" className="btn btn-warn" onClick={() => ctrl.current?.abort()}>Stop</button>
        ) : (
          <button className="btn btn-primary" disabled={!input.trim()}>Ask</button>
        )}
      </form>
    </aside>
  );
}
