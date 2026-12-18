"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import ShipmentForm from "../ShipmentForm";
import { Badge, Empty, ErrorNote, Kpi, Mono, Panel, Toast } from "../ui";
import { api, hhmm, useApi } from "@/lib/client";
import type { Page, ShipmentRow } from "@/lib/types";

export default function Warehouse() {
  const inbound = useApi<Page<ShipmentRow>>("/api/shipments?status=created,failed&pageSize=50", 15000);
  const toLoad = useApi<Page<ShipmentRow>>("/api/shipments?status=assigned,picked_up&pageSize=50", 15000);
  const atDepot = useApi<Page<ShipmentRow>>("/api/shipments?status=received&pageSize=50", 15000);
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const [label, setLabel] = useState<{ code: string; text: string; ref: string } | null>(null);
  const keys = useRef<Record<number, string>>({});
  const reload = () => { inbound.reload(); toLoad.reload(); atDepot.reload(); };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setToast({ msg: ok, kind: "ok" }); reload(); } catch (e) { setToast({ msg: (e as Error).message, kind: "err" }); }
  };
  const printLabel = async (s: ShipmentRow) => {
    keys.current[s.id] ??= crypto.randomUUID(); // reused on retry so the carrier never issues two labels
    try {
      const r = await api<{ carrier_ref: string; label_text: string; replayed: boolean }>(`/api/shipments/${s.id}/label`, { method: "POST", headers: { "idempotency-key": keys.current[s.id] } });
      setLabel({ code: s.code, text: r.label_text, ref: r.carrier_ref });
    } catch (e) { setToast({ msg: (e as Error).message, kind: "err" }); }
  };

  const byRoute = Object.entries((toLoad.data?.items ?? []).reduce<Record<string, ShipmentRow[]>>((m, s) => ((m[s.vehicle_id ?? "?"] ??= []).push(s), m), {}));

  return (
    <div className="flex-1">
      <section className="grid grid-cols-2 gap-px border-b border-line bg-line lg:grid-cols-3">
        <Kpi label="Inbound / returns" value={inbound.data?.total ?? "—"} />
        <Kpi label="At depot, awaiting dispatch" value={atDepot.data?.total ?? "—"} />
        <Kpi label="To load" value={(toLoad.data?.items ?? []).filter((s) => s.status === "assigned").length} tone="#2bd4b4" />
      </section>
      <main className="mx-auto grid max-w-[1400px] gap-4 p-4 sm:p-6 lg:grid-cols-2">
        <Panel title="Receive inbound and returns">
          <ErrorNote error={inbound.error} />
          {!inbound.data?.items.length && <Empty>Nothing to receive.</Empty>}
          <ul>
            {inbound.data?.items.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 border-b border-soft px-5 py-3 last:border-0">
                <Mono className="text-[13px]">{s.code}</Mono>
                <span className="min-w-0 flex-1 truncate text-sm text-muted">{s.recipient} · {Number(s.weight_kg)} kg</span>
                <Badge status={s.status} />
                <button type="button" className="btn" onClick={() => act(() => api(`/api/shipments/${s.id}/receive`, { method: "POST" }), `${s.code} received`)}>{s.status === "failed" ? "Take back" : "Receive"}</button>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Load vehicles">
          <ErrorNote error={toLoad.error} />
          {!byRoute.length && <Empty>No planned routes waiting to be loaded.</Empty>}
          {byRoute.map(([veh, list]) => (
            <div key={veh} className="border-b border-soft px-5 py-3 last:border-0">
              <div className="mb-2 flex items-center justify-between"><Mono>{veh}</Mono><span className="text-xs text-muted">{list.filter((s) => s.status === "picked_up").length}/{list.length} loaded</span></div>
              <ul className="space-y-1.5">
                {list.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <Mono className="text-[13px]">{s.code}</Mono>
                    <span className="min-w-0 flex-1 truncate text-muted">{s.recipient}</span>
                    <button type="button" className="btn min-h-0 px-2 py-1 text-xs" onClick={() => printLabel(s)}>Label</button>
                    {s.status === "assigned"
                      ? <button type="button" className="btn btn-primary min-h-0 px-2 py-1 text-xs" onClick={() => act(() => api(`/api/shipments/${s.id}/load`, { method: "POST" }), `${s.code} loaded on ${veh}`)}>Scan loaded</button>
                      : <Badge status="picked_up" />}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Panel>

        <Panel title={`At depot · ${atDepot.data?.total ?? 0}`}>
          <ul className="max-h-80 overflow-y-auto">
            {atDepot.data?.items.map((s) => (
              <li key={s.id} className="flex items-center gap-3 border-b border-soft px-5 py-2.5 text-sm last:border-0">
                <Link href={`/app/shipments/${s.id}`} className="font-mono text-[13px] hover:underline">{s.code}</Link>
                <span className="min-w-0 flex-1 truncate text-muted">{s.recipient}</span>
                <Mono className="text-xs text-muted">{hhmm(s.window_start)}–{hhmm(s.window_end)}</Mono>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="New shipment">
          <ShipmentForm pickCustomer onCreated={(c) => { setToast({ msg: `${c} created`, kind: "ok" }); reload(); }} />
        </Panel>
      </main>
      {label && (
        <div className="fixed inset-0 z-[1150] flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Shipping label">
          <div className="card w-full max-w-lg p-5">
            <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Label · {label.code}</h2><button type="button" className="btn" onClick={() => setLabel(null)}>Close</button></div>
            <p className="mb-2 text-sm text-muted">Carrier reference <Mono className="text-fg">{label.ref}</Mono> (sandbox carrier)</p>
            <pre className="overflow-x-auto rounded bg-deep p-3 font-mono text-xs text-dim">{label.text}</pre>
          </div>
        </div>
      )}
      {toast && <Toast msg={toast.msg} kind={toast.kind} onClose={() => setToast(null)} />}
    </div>
  );
}
