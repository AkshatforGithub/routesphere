"use client";
import { useState } from "react";
import SignaturePad, { compressPhoto } from "../SignaturePad";
import { Badge, Empty, ErrorNote, Mono, Toast } from "../ui";
import { api, hhmm, useApi } from "@/lib/client";
import type { RouteRow, Stop } from "@/lib/types";

export default function Driver() {
  const routes = useApi<RouteRow[]>("/api/routes", 15000);
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const route = routes.data?.[0];
  const current = route?.stops.find((s) => s.status === "out_for_delivery");

  const start = async () => {
    try { await api(`/api/routes/${route!.id}/start`, { method: "POST" }); setToast({ msg: "Route started. First stop is out for delivery.", kind: "ok" }); routes.reload(); }
    catch (e) { setToast({ msg: (e as Error).message, kind: "err" }); }
  };

  return (
    <main className="mx-auto w-full max-w-[720px] space-y-4 px-4 py-5">
      <ErrorNote error={routes.error} />
      {!route && !routes.loading && <div className="card"><Empty>No route assigned yet. Dispatch will assign one.</Empty></div>}
      {route && (
        <>
          <section className="card px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs uppercase tracking-[0.08em] text-muted">Route {route.id} · {route.depot_id === "DEP-N" ? "Depot North" : "Depot South"}</div>
                <h1 className="mt-1 font-mono text-2xl">{route.vehicle_id}</h1>
              </div>
              <Badge status={route.status} />
            </div>
            <div className="mt-3 text-sm text-muted">
              {route.stops.filter((s) => s.status === "delivered").length} of {route.stops.length} delivered · {Number(route.planned_km)} km planned
            </div>
            {route.status === "planned" && (
              <div className="mt-4">
                {route.stops.some((s) => s.status === "assigned") && <p className="mb-2 text-sm text-amber">Waiting for the warehouse to load {route.stops.filter((s) => s.status === "assigned").length} shipment(s).</p>}
                <button type="button" className="btn btn-primary w-full py-3 text-base" onClick={start}>Start route</button>
              </div>
            )}
          </section>
          {current && <CurrentStop stop={current} onDone={(m) => { setToast({ msg: m, kind: "ok" }); routes.reload(); }} onError={(m) => setToast({ msg: m, kind: "err" })} />}
          <section className="card">
            <h2 className="border-b border-line px-5 py-3 text-[15px] font-semibold">Stops</h2>
            <ol>
              {route.stops.map((s) => (
                <li key={s.id} className="flex items-center gap-3 border-b border-soft px-5 py-3 last:border-0">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-line font-mono text-xs">{s.seq}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{s.recipient}</div>
                    <div className="truncate text-xs text-muted">{s.address}</div>
                  </div>
                  <div className="text-right">
                    <Badge status={s.status} delayed={s.delayed && !["delivered", "failed"].includes(s.status)} />
                    <div className="mt-1 font-mono text-xs text-muted">{s.status === "delivered" || s.status === "failed" ? "" : `ETA ${hhmm(s.eta)}`}</div>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
      {toast && <Toast msg={toast.msg} kind={toast.kind} onClose={() => setToast(null)} />}
    </main>
  );
}

function CurrentStop({ stop, onDone, onError }: { stop: Stop; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [name, setName] = useState("");
  const [sig, setSig] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [mode, setMode] = useState<"deliver" | "fail">("deliver");
  const [reason, setReason] = useState("Recipient not available");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      if (mode === "deliver") {
        await api(`/api/shipments/${stop.id}/proof`, { body: { recipientName: name, signature: sig, ...(photo ? { photo } : {}) } });
        onDone(`${stop.code} delivered.`);
      } else {
        await api(`/api/shipments/${stop.id}/fail`, { body: { reason } });
        onDone(`${stop.code} marked failed. It returns to the depot.`);
      }
    } catch (e) { onError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <section className="card overflow-hidden border-teal/50">
      <div className="bg-raised px-5 py-4">
        <div className="text-xs uppercase tracking-[0.08em] text-teal">Current stop {stop.seq}</div>
        <h2 className="mt-1 text-xl font-semibold">{stop.recipient}</h2>
        <p className="text-sm text-muted">{stop.address}</p>
        <p className="mt-1 text-sm text-dim"><Mono>{stop.code}</Mono> · {Number(stop.weight_kg)} kg · window {hhmm(stop.window_start)}–{hhmm(stop.window_end)}</p>
        {stop.notes && <p className="mt-2 rounded border border-line px-3 py-2 text-sm text-dim">Note: {stop.notes}</p>}
      </div>
      <div className="space-y-4 px-5 py-4">
        <div className="flex gap-2" role="radiogroup" aria-label="Outcome">
          <button type="button" role="radio" aria-checked={mode === "deliver"} className={`btn flex-1 ${mode === "deliver" ? "border-teal text-teal" : ""}`} onClick={() => setMode("deliver")}>Delivered</button>
          <button type="button" role="radio" aria-checked={mode === "fail"} className={`btn flex-1 ${mode === "fail" ? "border-coral text-coral" : ""}`} onClick={() => setMode("fail")}>Could not deliver</button>
        </div>
        {mode === "deliver" ? (
          <>
            <div>
              <label className="label" htmlFor="rname">Received by</label>
              <input id="rname" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name of the person signing" />
            </div>
            <div>
              <span className="label">Signature</span>
              <SignaturePad onChange={setSig} />
            </div>
            <div>
              <label className="label" htmlFor="photo">Photo (optional)</label>
              <input id="photo" type="file" accept="image/*" capture="environment" className="text-sm text-muted file:btn file:mr-3"
                onChange={async (e) => { const f = e.target.files?.[0]; setPhoto(f ? await compressPhoto(f) : null); }} />
              {photo && <p className="mt-1 text-xs text-leaf">Photo attached</p>}
            </div>
            <button type="button" className="btn btn-primary w-full py-3 text-base" disabled={busy || name.trim().length < 2 || !sig} onClick={submit}>
              {busy ? "Saving…" : "Capture proof of delivery"}
            </button>
          </>
        ) : (
          <>
            <div>
              <label className="label" htmlFor="reason">Reason</label>
              <select id="reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
                {["Recipient not available", "Business closed", "Address not found", "Refused by recipient", "Damaged parcel"].map((r) => <option key={r}>{r}</option>)}
              </select>
            </div>
            <button type="button" className="btn w-full border-coral py-3 text-base text-coral" disabled={busy} onClick={submit}>Report failed delivery</button>
          </>
        )}
      </div>
    </section>
  );
}
