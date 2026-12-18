"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import AgentPanel from "../AgentPanel";
import { Badge, Empty, ErrorNote, Kpi, Mono, Toast } from "../ui";
import { api, ApiFailure, hhmm, useApi } from "@/lib/client";
import { DEPOTS, type Driver, type Page, type RouteRow, type ShipmentRow, type Vehicle } from "@/lib/types";

const FleetMap = dynamic(() => import("../FleetMap"), { ssr: false, loading: () => <div className="h-full bg-deep" /> });

type Kpis = { kpi: { active: number; delayed: number; delivered: number; on_time_pct: number | null; vehicles_on_road: number; vehicles_available: number } };
type GpsRow = { event_id: string; vehicle_id: string; lat: number; lng: number; recorded_at: string; outcome: string; reject_reason: string | null };
type Plan = { stops: { id: number; seq: number; arrival: number; lateMin: number }[]; unassigned: { id: number }[]; totalKm: number; lateStops: number; loadKg: number };

export default function Dispatcher() {
  const kpis = useApi<Kpis>("/api/analytics", 15000);
  const routes = useApi<RouteRow[]>("/api/routes", 10000);
  const queue = useApi<Page<ShipmentRow>>("/api/shipments?status=received&pageSize=50", 15000);
  const gps = useApi<GpsRow[]>("/api/gps/recent", 10000);
  const vehicles = useApi<Vehicle[]>("/api/vehicles");
  const drivers = useApi<Driver[]>("/api/drivers");
  const [tab, setTab] = useState<"queue" | "routes" | "agent">("queue");
  const [selRoute, setSelRoute] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const [inject, setInject] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = () => { kpis.reload(); routes.reload(); queue.reload(); gps.reload(); vehicles.reload(); drivers.reload(); };
  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    try { setToast({ msg: await fn(), kind: "ok" }); refresh(); }
    catch (e) { setToast({ msg: (e as Error).message, kind: "err" }); }
    finally { setBusy(null); }
  };

  const k = kpis.data?.kpi;
  const delayedRoutes = (routes.data ?? []).flatMap((r) => r.stops.filter((s) => s.delayed && !["delivered", "failed"].includes(s.status)));

  return (
    <div className="flex flex-1 flex-col">
      <section className="grid grid-cols-2 gap-px border-b border-line bg-line lg:grid-cols-4" aria-label="Key figures">
        <Kpi label="Active shipments" value={k?.active ?? "—"} />
        <Kpi label="On time" value={k?.on_time_pct != null ? `${k.on_time_pct}%` : "—"} tone="#2bd4b4" />
        <Kpi label="Delayed" value={k?.delayed ?? "—"} tone="#f5a524" />
        <Kpi label="Vehicles on road" value={k ? `${k.vehicles_on_road}/${k.vehicles_available}` : "—"} />
      </section>

      <main className="flex flex-1 flex-wrap">
        <div className="relative min-h-[460px] min-w-0 flex-[999_1_560px] border-r border-line bg-deep">
          <FleetMap routes={routes.data ?? []} selected={selRoute} />
          <div className="absolute left-14 top-3 z-[500] flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={!!busy} onClick={() => run("sim", async () => {
              const r = await api<{ summary: Record<string, number> }>("/api/gps/simulate", { body: inject ? { duplicate: true, outOfOrder: true, badPoint: true } : {} });
              return `GPS tick: ${Object.entries(r.summary).map(([a, b]) => `${b} ${a}`).join(", ") || "no active vehicles"}`;
            })}>{busy === "sim" ? "Sending…" : "Simulate GPS tick"}</button>
            <label className="btn cursor-pointer select-none">
              <input type="checkbox" checked={inject} onChange={(e) => setInject(e.target.checked)} className="accent-[#f5a524]" /> Inject bad events
            </label>
            <button type="button" className="btn btn-warn" disabled={!!busy} onClick={() => run("delay", async () => {
              const r = await api<{ newlyDelayed: number[]; delayedNow: number }>("/api/eta/check", { method: "POST" });
              return `Delay check: ${r.newlyDelayed.length} newly delayed, ${r.delayedNow} delayed in total`;
            })}>Check delays</button>
          </div>
        </div>

        <aside className="flex min-w-0 flex-[1_1_380px] flex-col bg-panel">
          <div className="flex border-b border-line" role="tablist">
            {([["queue", `Queue · ${queue.data?.total ?? 0}`], ["routes", `Routes · ${routes.data?.length ?? 0}`], ["agent", `Triage${delayedRoutes.length ? ` · ${delayedRoutes.length}` : ""}`]] as const).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} type="button" onClick={() => setTab(id)}
                className={`flex-1 px-3 py-3 text-sm ${tab === id ? "border-b-2 border-teal text-fg" : "text-muted hover:text-fg"}`}>{label}</button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto">
            {tab === "queue" && <Queue rows={queue.data?.items ?? []} error={queue.error} vehicles={vehicles.data ?? []} drivers={drivers.data ?? []} onDone={(m) => { setToast({ msg: m, kind: "ok" }); refresh(); }} onError={(m) => setToast({ msg: m, kind: "err" })} />}
            {tab === "routes" && <Routes rows={routes.data ?? []} selected={selRoute} onSelect={setSelRoute} />}
            {tab === "agent" && <div className="p-3"><AgentPanel onChange={refresh} /></div>}
          </div>
          <div className="border-t border-line px-5 py-3">
            <div className="mb-2 text-xs uppercase tracking-[0.08em] text-muted">GPS event stream</div>
            <ul className="max-h-36 space-y-0.5 overflow-y-auto font-mono text-xs leading-relaxed text-dim">
              {(gps.data ?? []).slice(0, 12).map((g) => (
                <li key={g.event_id} className={g.outcome === "rejected" ? "text-coral" : g.outcome === "late" ? "text-amber" : ""}>
                  {hhmm(g.recorded_at)} {g.vehicle_id} {g.lat.toFixed(3)},{g.lng.toFixed(3)} {g.outcome === "accepted" ? "ok" : g.outcome === "late" ? "out of order · kept in history" : `rejected · ${g.reject_reason}`}
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </main>
      {toast && <Toast msg={toast.msg} kind={toast.kind} onClose={() => setToast(null)} />}
    </div>
  );
}

function Queue({ rows, error, vehicles, drivers, onDone, onError }: { rows: ShipmentRow[]; error: string | null; vehicles: Vehicle[]; drivers: Driver[]; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [vehicleId, setVehicleId] = useState("");
  const [driverId, setDriverId] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const vehicle = vehicles.find((v) => v.id === vehicleId);
  const chosen = rows.filter((r) => picked.includes(r.id));
  const load = chosen.reduce((a, r) => a + Number(r.weight_kg), 0);
  const usable = vehicles.filter((v) => v.status === "active" && v.route_status !== "active");
  const freeDrivers = drivers.filter((d) => d.active && (!d.route_id || (vehicle?.route_id && d.route_id === vehicle.route_id)));
  const byCode = useMemo(() => Object.fromEntries(rows.map((r) => [r.id, r.code])), [rows]);

  const toggle = (id: number) => { setPlan(null); setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); };

  async function preview() {
    if (!vehicle) return;
    setBusy(true);
    try {
      const depot = DEPOTS[vehicle.depot_id];
      setPlan(await api<Plan>("/api/routes/plan", { body: {
        start: { lat: depot.lat, lng: depot.lng }, startTime: Date.now(), capacityKg: Number(vehicle.capacity_kg),
        stops: chosen.map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, weightKg: Number(s.weight_kg), windowStart: Date.parse(s.window_start), windowEnd: Date.parse(s.window_end) })),
      } }));
    } catch (e) { onError((e as Error).message); } finally { setBusy(false); }
  }

  async function assign() {
    setBusy(true);
    try {
      const r = await api<{ routeId: number; plan: Plan }>("/api/dispatch/assign", { body: {
        shipmentIds: picked, vehicleId, driverId, expectedVersions: Object.fromEntries(chosen.map((s) => [s.id, s.version])),
      } });
      onDone(`Route ${r.routeId}: ${r.plan.stops.length} stops, ${r.plan.totalKm} km, ${r.plan.lateStops} late`);
      setPicked([]); setPlan(null);
    } catch (e) {
      const f = e as ApiFailure;
      onError(f.details ? `${f.message}: ${JSON.stringify(f.details)}` : f.message);
    } finally { setBusy(false); }
  }

  return (
    <div>
      <ErrorNote error={error} />
      {!rows.length && !error && <Empty>Nothing waiting at the depots.</Empty>}
      <ul>
        {rows.map((r) => (
          <li key={r.id} className="border-b border-soft">
            <label className="flex cursor-pointer items-center gap-3 px-5 py-2.5 hover:bg-raised">
              <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} className="size-4 accent-[#2bd4b4]" aria-label={`Select ${r.code}`} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><Mono className="text-[13px]">{r.code}</Mono><span className="text-xs text-muted">{r.depot_id === "DEP-N" ? "North" : "South"}</span></div>
                <div className="truncate text-xs text-muted">{r.recipient} · {Number(r.weight_kg)} kg</div>
              </div>
              <Mono className="text-right text-xs text-muted">{hhmm(r.window_start)}–{hhmm(r.window_end)}</Mono>
            </label>
          </li>
        ))}
      </ul>
      {!!picked.length && (
        <div className="space-y-3 border-b border-line bg-deep px-5 py-4">
          <div className="text-sm">{picked.length} selected · {load} kg{vehicle ? ` of ${Number(vehicle.capacity_kg)} kg` : ""}</div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor="veh">Vehicle</label>
              <select id="veh" className="input" value={vehicleId} onChange={(e) => { setVehicleId(e.target.value); setPlan(null); }}>
                <option value="">Choose…</option>
                {usable.map((v) => <option key={v.id} value={v.id}>{v.id} · {Number(v.capacity_kg)} kg · {v.depot_id === "DEP-N" ? "N" : "S"}{v.service_overdue ? " · service overdue" : ""}{v.route_id ? " · planned" : ""}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="drv">Driver</label>
              <select id="drv" className="input" value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                <option value="">Choose…</option>
                {freeDrivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn" disabled={!vehicle || busy} onClick={preview}>Optimize preview</button>
            <button type="button" className="btn btn-primary" disabled={!vehicleId || !driverId || busy} onClick={assign}>Assign</button>
          </div>
          {plan && (
            <div className="rounded border border-line p-3 text-xs">
              <div className="mb-2 text-dim">{plan.totalKm} km · {plan.loadKg} kg · {plan.lateStops ? <span className="text-amber">{plan.lateStops} late</span> : "all on time"}{plan.unassigned.length ? <span className="text-coral"> · {plan.unassigned.length} over capacity</span> : ""}</div>
              <ol className="space-y-0.5 font-mono">
                {plan.stops.map((s) => <li key={s.id}>{s.seq}. {byCode[s.id]} · ETA {hhmm(new Date(s.arrival).toISOString())}{s.lateMin ? <span className="text-amber"> +{s.lateMin}m</span> : ""}</li>)}
                {plan.unassigned.map((u) => <li key={u.id} className="text-coral">— {byCode[u.id]} does not fit</li>)}
              </ol>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Routes({ rows, selected, onSelect }: { rows: RouteRow[]; selected: number | null; onSelect: (id: number | null) => void }) {
  if (!rows.length) return <Empty>No open routes.</Empty>;
  return (
    <ul>
      {rows.map((r) => {
        const load = r.stops.filter((s) => !["delivered", "failed"].includes(s.status)).reduce((a, s) => a + Number(s.weight_kg), 0);
        return (
          <li key={r.id} className={`border-b border-soft ${selected === r.id ? "bg-raised" : ""}`}>
            <button type="button" className="w-full px-5 py-3 text-left hover:bg-raised" onClick={() => onSelect(selected === r.id ? null : r.id)} aria-pressed={selected === r.id}>
              <div className="flex items-center justify-between gap-2">
                <span><Mono className="text-[13px]">{r.vehicle_id}</Mono> <span className="text-sm text-muted">· {r.driver_name}</span></span>
                <Badge status={r.status} />
              </div>
              <div className="mt-1 text-xs text-muted">Route {r.id} · {r.stops.length} stops · {Number(r.planned_km)} km · {load}/{Number(r.capacity_kg)} kg</div>
            </button>
            {selected === r.id && (
              <ol className="px-5 pb-3">
                {r.stops.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 py-1 text-xs">
                    <span className="w-4 text-right font-mono text-muted">{s.seq}</span>
                    <Link href={`/app/shipments/${s.id}`} className="font-mono underline-offset-2 hover:underline">{s.code}</Link>
                    <span className="min-w-0 flex-1 truncate text-muted">{s.recipient}</span>
                    <Badge status={s.status} delayed={s.delayed && !["delivered", "failed"].includes(s.status)} />
                    <Mono className="w-11 text-right text-muted">{["delivered", "failed"].includes(s.status) ? "done" : hhmm(s.eta)}</Mono>
                  </li>
                ))}
              </ol>
            )}
          </li>
        );
      })}
    </ul>
  );
}
