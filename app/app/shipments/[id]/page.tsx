"use client";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useUser } from "@/components/Shell";
import { Badge, ErrorNote, Mono, Panel, Toast } from "@/components/ui";
import { api, hhmm, useApi } from "@/lib/client";

const FleetMap = dynamic(() => import("@/components/FleetMap"), { ssr: false });

type Detail = {
  id: number; code: string; tracking_code: string; recipient: string; address: string; lat: number; lng: number; weight_kg: string;
  window_start: string; window_end: string; status: string; delayed: boolean; eta: string | null; notes: string | null; vehicle_id: string | null;
  stop_seq: number | null; route_id: number | null; delivered_at: string | null; customer_id: string; depot_id: string;
  events: { from_status: string | null; to_status: string; actor: string; note: string | null; at: string }[];
  proof: { recipient_name: string; captured_at: string; has_photo: boolean } | null;
  label: { carrier_ref: string } | null;
};

export default function ShipmentPage() {
  const { id } = useParams<{ id: string }>();
  const u = useUser();
  const d = useApi<Detail>(`/api/shipments/${id}`);
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const s = d.data;
  const act = async (path: string, ok: string) => {
    try { await api(path, { method: "POST" }); setToast({ msg: ok, kind: "ok" }); d.reload(); } catch (e) { setToast({ msg: (e as Error).message, kind: "err" }); }
  };
  const staff = ["dispatcher", "admin", "warehouse"].includes(u.role);
  return (
    <main className="mx-auto grid w-full max-w-[1200px] gap-4 p-4 sm:p-6 lg:grid-cols-[1fr_360px]">
      {d.error && <div className="lg:col-span-2"><ErrorNote error={d.error} /></div>}
      {s && (
        <>
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <div className="font-mono text-sm text-muted">{s.code} · tracking {s.tracking_code}</div>
                <h1 className="mt-1 text-2xl font-semibold">{s.recipient}</h1>
                <p className="text-sm text-muted">{s.address}</p>
              </div>
              <Badge status={s.status} delayed={s.delayed && !["delivered", "cancelled"].includes(s.status)} />
            </div>
            <dl className="grid grid-cols-2 gap-px bg-line text-sm sm:grid-cols-4">
              {[["Window", `${hhmm(s.window_start)}–${hhmm(s.window_end)}`], ["ETA", s.status === "delivered" ? `Delivered ${hhmm(s.delivered_at)}` : hhmm(s.eta)], ["Weight", `${Number(s.weight_kg)} kg`], ["Vehicle", s.vehicle_id ? `${s.vehicle_id} · stop ${s.stop_seq}` : "—"]].map(([k, v]) => (
                <div key={k} className="bg-panel px-5 py-3"><dt className="text-xs text-muted">{k}</dt><dd className="font-mono">{v}</dd></div>
              ))}
            </dl>
            <div className="h-72"><FleetMap points={[{ lat: s.lat, lng: s.lng, kind: "dest", label: s.code, color: s.delayed ? "#f5a524" : "#2bd4b4" }]} /></div>
            {staff && (
              <div className="flex flex-wrap gap-2 border-t border-line px-5 py-3">
                {s.status === "created" && <button type="button" className="btn" onClick={() => act(`/api/shipments/${s.id}/receive`, "Received at depot")}>Receive at depot</button>}
                {s.status === "failed" && <button type="button" className="btn" onClick={() => act(`/api/shipments/${s.id}/receive`, "Returned to depot")}>Take back at depot</button>}
                {s.status === "assigned" && u.role !== "warehouse" && <button type="button" className="btn" onClick={() => act(`/api/shipments/${s.id}/unassign`, "Back in the dispatch queue")}>Unassign</button>}
                {s.status === "assigned" && u.role !== "dispatcher" && <button type="button" className="btn" onClick={() => act(`/api/shipments/${s.id}/load`, "Loaded")}>Scan loaded</button>}
                {["created", "received", "assigned"].includes(s.status) && <button type="button" className="btn btn-warn" onClick={() => act(`/api/shipments/${s.id}/cancel`, "Cancelled")}>Cancel shipment</button>}
              </div>
            )}
            {s.notes && <p className="border-t border-line px-5 py-3 text-sm text-dim">Customer note: {s.notes}</p>}
          </section>
          <div className="space-y-4">
            <Panel title="History">
              <ol className="px-5 py-3">
                {s.events.map((e, i) => (
                  <li key={i} className="flex gap-3 pb-3 last:pb-0">
                    <div className="flex flex-col items-center"><span className="mt-1.5 size-2 rounded-full bg-teal" /><span className="w-px flex-1 bg-line" /></div>
                    <div className="text-sm">
                      <div><Badge status={e.to_status} /> <Mono className="ml-1 text-xs text-muted">{hhmm(e.at)}</Mono></div>
                      <div className="mt-0.5 text-xs text-muted">{e.note ?? ""}{staff ? ` · ${e.actor}` : ""}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>
            {s.proof && (
              <Panel title="Proof of delivery">
                <p className="px-5 py-3 text-sm">Signed by <strong>{s.proof.recipient_name}</strong> at {hhmm(s.proof.captured_at)}{s.proof.has_photo ? " · photo on file" : ""}</p>
              </Panel>
            )}
            {s.label && <Panel title="Shipping label"><p className="px-5 py-3 font-mono text-sm">{s.label.carrier_ref}</p></Panel>}
          </div>
        </>
      )}
      {toast && <Toast msg={toast.msg} kind={toast.kind} onClose={() => setToast(null)} />}
    </main>
  );
}
