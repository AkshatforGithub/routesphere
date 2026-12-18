"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Badge, Empty, ErrorNote, Mono, Panel } from "@/components/ui";
import { hhmm, useApi } from "@/lib/client";
import type { Page, ShipmentRow } from "@/lib/types";

const STATUSES = ["", "created", "received", "assigned", "picked_up", "in_transit", "out_for_delivery", "delivered", "failed", "cancelled"];

function List() {
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [status, setStatus] = useState("");
  const [delayed, setDelayed] = useState(false);
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), pageSize: "20", ...(q ? { q } : {}), ...(status ? { status } : {}), ...(delayed ? { delayed: "true" } : {}) });
  const list = useApi<Page<ShipmentRow>>(`/api/shipments?${qs}`);
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / 20));
  return (
    <main className="mx-auto w-full max-w-[1400px] p-4 sm:p-6">
      <Panel title={`Shipments · ${list.data?.total ?? 0}`} action={
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="q">Search</label>
          <input id="q" className="input w-48" placeholder="Code or recipient" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          <label className="sr-only" htmlFor="st">Status</label>
          <select id="st" className="input w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            {STATUSES.map((s) => <option key={s} value={s}>{s ? s.replace(/_/g, " ") : "All statuses"}</option>)}
          </select>
          <label className="btn cursor-pointer"><input type="checkbox" checked={delayed} onChange={(e) => { setDelayed(e.target.checked); setPage(1); }} className="accent-[#f5a524]" /> Delayed only</label>
        </div>
      }>
        <ErrorNote error={list.error} />
        {!list.data?.items.length && !list.loading && <Empty>No shipments match.</Empty>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-[0.08em] text-muted">
              <th className="px-5 py-2 font-normal">Shipment</th><th className="font-normal">Recipient</th><th className="font-normal">Depot</th><th className="font-normal">Window</th><th className="font-normal">ETA</th><th className="font-normal">Vehicle</th><th className="px-5 font-normal">Status</th>
            </tr></thead>
            <tbody>
              {list.data?.items.map((s) => (
                <tr key={s.id} className="border-t border-soft hover:bg-raised">
                  <td className="px-5 py-2.5"><Link href={`/app/shipments/${s.id}`} className="font-mono hover:underline">{s.code}</Link></td>
                  <td className="max-w-56 truncate">{s.recipient}</td>
                  <td className="text-muted">{s.depot_id === "DEP-N" ? "North" : "South"}</td>
                  <td className="font-mono text-xs text-muted">{hhmm(s.window_start)}–{hhmm(s.window_end)}</td>
                  <td className="font-mono text-xs">{hhmm(s.eta)}</td>
                  <td><Mono className="text-xs">{s.vehicle_id ?? "—"}</Mono></td>
                  <td className="px-5"><Badge status={s.status} delayed={s.delayed && !["delivered", "cancelled"].includes(s.status)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3 text-sm">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="text-muted">Page {page} of {pages}</span>
          <button type="button" className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </Panel>
    </main>
  );
}

export default function Shipments() {
  return <Suspense><List /></Suspense>;
}
