"use client";
import { ErrorNote, Kpi, Mono, Panel } from "@/components/ui";
import { useApi } from "@/lib/client";

type A = {
  kpi: { active: number; delayed: number; delivered: number; on_time_pct: number | null; vehicles_on_road: number; vehicles_available: number };
  byStatus: { status: string; n: number }[];
  byDepot: { depot: string; shipments: number; delayed: number; delivered: number }[];
  gps: { outcome: string; n: number }[];
  notifications: { status: string; n: number }[];
  routes: { id: number; vehicle_id: string; status: string; planned_km: string; capacity_kg: string; load_kg: string; stops: number }[];
};

function Bars({ rows }: { rows: { label: string; n: number; color?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <ul className="space-y-2 px-5 py-4">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[120px_1fr_40px] items-center gap-3 text-sm">
          <span className="truncate text-muted">{r.label}</span>
          <span className="h-2.5 rounded-sm bg-soft"><span className="block h-full rounded-sm" style={{ width: `${(r.n / max) * 100}%`, background: r.color ?? "#2bd4b4" }} /></span>
          <Mono className="text-right">{r.n}</Mono>
        </li>
      ))}
    </ul>
  );
}

export default function Analytics() {
  const a = useApi<A>("/api/analytics", 30000);
  const d = a.data;
  return (
    <div className="flex-1">
      <section className="grid grid-cols-2 gap-px border-b border-line bg-line lg:grid-cols-4">
        <Kpi label="Delivered today" value={d?.kpi.delivered ?? "—"} tone="#7fb77e" />
        <Kpi label="On time" value={d?.kpi.on_time_pct != null ? `${d.kpi.on_time_pct}%` : "—"} tone="#2bd4b4" />
        <Kpi label="Delayed now" value={d?.kpi.delayed ?? "—"} tone="#f5a524" />
        <Kpi label="Fleet in use" value={d ? `${Math.round((100 * d.kpi.vehicles_on_road) / Math.max(1, d.kpi.vehicles_available))}%` : "—"} />
      </section>
      <main className="mx-auto grid max-w-[1400px] gap-4 p-4 sm:p-6 lg:grid-cols-2">
        <ErrorNote error={a.error} />
        <Panel title="Shipments by status"><Bars rows={(d?.byStatus ?? []).map((r) => ({ label: r.status.replace(/_/g, " "), n: r.n }))} /></Panel>
        <Panel title="Depots">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-[0.08em] text-muted"><th className="px-5 py-2 font-normal">Depot</th><th className="font-normal">Shipments</th><th className="font-normal">Delivered</th><th className="px-5 font-normal">Delayed</th></tr></thead>
            <tbody>{d?.byDepot.map((r) => <tr key={r.depot} className="border-t border-soft"><td className="px-5 py-2.5">{r.depot}</td><td className="font-mono">{r.shipments}</td><td className="font-mono">{r.delivered}</td><td className={`px-5 font-mono ${r.delayed ? "text-amber" : ""}`}>{r.delayed}</td></tr>)}</tbody>
          </table>
        </Panel>
        <Panel title="Route load (open routes)"><Bars rows={(d?.routes ?? []).map((r) => ({ label: `${r.vehicle_id} · #${r.id}`, n: Math.round((100 * Number(r.load_kg)) / Number(r.capacity_kg)), color: Number(r.load_kg) / Number(r.capacity_kg) > 0.9 ? "#f5a524" : "#5b8def" }))} /><p className="px-5 pb-4 text-xs text-muted">Percent of vehicle capacity used.</p></Panel>
        <Panel title="GPS feed quality (24 h)"><Bars rows={(d?.gps ?? []).map((r) => ({ label: r.outcome, n: r.n, color: r.outcome === "accepted" ? "#7fb77e" : r.outcome === "late" ? "#f5a524" : "#ff6b5e" }))} /></Panel>
      </main>
    </div>
  );
}
