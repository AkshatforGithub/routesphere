"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { useUser } from "@/components/Shell";
import { Badge, ErrorNote, Mono, Panel, Toast } from "@/components/ui";
import { ago, api, hhmm, useApi } from "@/lib/client";
import type { Vehicle } from "@/lib/types";

const FleetMap = dynamic(() => import("@/components/FleetMap"), { ssr: false });

type Maint = { id: number; vehicle_id: string; kind: string; notes: string | null; scheduled_for: string; completed_at: string | null; cost: string | null };
type Hist = { event_id: string; lat: number; lng: number; recorded_at: string; outcome: string; reject_reason: string | null };

export default function Fleet() {
  const u = useUser();
  const vehicles = useApi<Vehicle[]>("/api/vehicles", 20000);
  const maint = useApi<Maint[]>("/api/maintenance");
  const [hist, setHist] = useState<{ id: string; rows: Hist[] } | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const [form, setForm] = useState({ vehicleId: "VAN-07", kind: "service", scheduledFor: new Date().toISOString().slice(0, 10), notes: "", takeOffRoad: false });
  const admin = u.role === "admin";
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); setToast({ msg: ok, kind: "ok" }); vehicles.reload(); maint.reload(); } catch (e) { setToast({ msg: (e as Error).message, kind: "err" }); }
  };
  const showHistory = async (id: string) => {
    try { setHist({ id, rows: await api<Hist[]>(`/api/vehicles/${id}/history?hours=8`) }); } catch (e) { setToast({ msg: (e as Error).message, kind: "err" }); }
  };
  const trail = (hist?.rows ?? []).filter((h) => h.outcome !== "rejected");

  return (
    <main className="mx-auto grid w-full max-w-[1400px] gap-4 p-4 sm:p-6 lg:grid-cols-2">
      <Panel title="Vehicles" className="lg:col-span-2">
        <ErrorNote error={vehicles.error} />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-[0.08em] text-muted"><th className="px-5 py-2 font-normal">Vehicle</th><th className="font-normal">Depot</th><th className="font-normal">Capacity</th><th className="font-normal">Service due</th><th className="font-normal">Route</th><th className="font-normal">Last position</th><th className="font-normal">Status</th><th className="px-5 font-normal"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {vehicles.data?.map((v) => (
                <tr key={v.id} className="border-t border-soft">
                  <td className="px-5 py-2.5"><Mono>{v.id}</Mono> <span className="text-xs text-muted">{v.kind}</span></td>
                  <td className="text-muted">{v.depot_id === "DEP-N" ? "North" : "South"}</td>
                  <td className="font-mono text-xs">{Number(v.capacity_kg)} kg</td>
                  <td className={`font-mono text-xs ${v.service_overdue ? "text-coral" : "text-muted"}`}>{v.service_due.slice(0, 10)}{v.service_overdue ? " · overdue" : ""}</td>
                  <td className="text-xs">{v.route_id ? `#${v.route_id} ${v.route_status} · ${v.driver_name}` : <span className="text-muted">idle</span>}</td>
                  <td className="text-xs text-muted">{v.position_at ? ago(v.position_at) : "—"}</td>
                  <td><Badge status={v.status} /></td>
                  <td className="px-5 text-right"><button type="button" className="btn min-h-0 px-2 py-1 text-xs" onClick={() => showHistory(v.id)}>Location history</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title={hist ? `Location history · ${hist.id} · last 8 h` : "Location history"}>
        {!hist ? <p className="px-5 py-6 text-sm text-muted">Pick a vehicle. Every view of location history is recorded in the audit log.</p> : (
          <>
            <div className="h-72"><FleetMap points={trail.map((h, i) => ({ lat: h.lat, lng: h.lng, kind: i === trail.length - 1 ? "vehicle" : "stop", label: i === trail.length - 1 ? hist.id : hhmm(h.recorded_at), color: h.outcome === "late" ? "#f5a524" : "#2bd4b4" }))} /></div>
            <ul className="max-h-48 overflow-y-auto font-mono text-xs">
              {hist.rows.slice().reverse().map((h) => (
                <li key={h.event_id} className={`flex gap-3 border-t border-soft px-5 py-1 ${h.outcome === "rejected" ? "text-coral" : h.outcome === "late" ? "text-amber" : "text-dim"}`}>
                  <span>{hhmm(h.recorded_at)}</span><span>{h.lat.toFixed(4)},{h.lng.toFixed(4)}</span><span>{h.outcome}{h.reject_reason ? ` · ${h.reject_reason}` : ""}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>

      <Panel title="Maintenance">
        <ul className="max-h-72 overflow-y-auto">
          {maint.data?.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 border-b border-soft px-5 py-2.5 text-sm">
              <Mono>{m.vehicle_id}</Mono>
              <span className="capitalize">{m.kind}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted">{m.notes}</span>
              <Mono className="text-xs text-muted">{m.scheduled_for.slice(0, 10)}</Mono>
              {m.completed_at ? <Badge status="completed" /> : admin
                ? <button type="button" className="btn min-h-0 px-2 py-1 text-xs" onClick={() => act(() => api(`/api/maintenance/${m.id}/complete`, { body: {} }), `${m.vehicle_id} ${m.kind} completed`)}>Mark done</button>
                : <Badge status="queued" />}
            </li>
          ))}
        </ul>
        {admin && (
          <form className="grid grid-cols-2 gap-2 border-t border-line px-5 py-4" onSubmit={(e) => { e.preventDefault(); act(() => api("/api/maintenance", { body: { ...form, notes: form.notes || undefined } }), "Maintenance scheduled"); }}>
            <div><label className="label" htmlFor="mv">Vehicle</label><select id="mv" className="input" value={form.vehicleId} onChange={(e) => setForm({ ...form, vehicleId: e.target.value })}>{vehicles.data?.map((v) => <option key={v.id}>{v.id}</option>)}</select></div>
            <div><label className="label" htmlFor="mk">Type</label><select id="mk" className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{["service", "repair", "inspection", "tyres"].map((k) => <option key={k}>{k}</option>)}</select></div>
            <div><label className="label" htmlFor="md">Date</label><input id="md" type="date" className="input" value={form.scheduledFor} onChange={(e) => setForm({ ...form, scheduledFor: e.target.value })} /></div>
            <div><label className="label" htmlFor="mn">Notes</label><input id="mn" className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
            <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.takeOffRoad} onChange={(e) => setForm({ ...form, takeOffRoad: e.target.checked })} className="accent-[#f5a524]" /> Take the vehicle off the road now</label>
            <button className="btn btn-primary col-span-2 justify-self-start">Schedule</button>
          </form>
        )}
      </Panel>
      {toast && <Toast msg={toast.msg} kind={toast.kind} onClose={() => setToast(null)} />}
    </main>
  );
}
