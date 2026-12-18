"use client";
import Link from "next/link";
import { useState } from "react";
import ShipmentForm from "../ShipmentForm";
import { Badge, Empty, ErrorNote, Mono, Panel, Toast } from "../ui";
import { hhmm, useApi } from "@/lib/client";
import type { Page, ShipmentRow } from "@/lib/types";

export default function Customer() {
  const list = useApi<Page<ShipmentRow>>("/api/shipments?pageSize=50", 20000);
  const [toast, setToast] = useState<string | null>(null);
  const items = list.data?.items ?? [];
  const live = items.filter((s) => ["in_transit", "out_for_delivery"].includes(s.status));
  return (
    <main className="mx-auto grid w-full max-w-[1200px] gap-4 p-4 sm:p-6 lg:grid-cols-[1fr_380px]">
      <Panel title="Your shipments" action={<span className="text-sm text-muted">{live.length} on the way</span>}>
        <ErrorNote error={list.error} />
        {!items.length && !list.loading && <Empty>No shipments yet. Create one on the right.</Empty>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-[0.08em] text-muted"><th className="px-5 py-2 font-normal">Shipment</th><th className="font-normal">Recipient</th><th className="font-normal">Window</th><th className="font-normal">Status</th><th className="px-5 font-normal">Track</th></tr></thead>
            <tbody>
              {items.map((s) => (
                <tr key={s.id} className="border-t border-soft">
                  <td className="px-5 py-2.5"><Link className="font-mono hover:underline" href={`/app/shipments/${s.id}`}>{s.code}</Link></td>
                  <td className="text-muted">{s.recipient}</td>
                  <td className="font-mono text-xs text-muted">{hhmm(s.window_start)}–{hhmm(s.window_end)}{["in_transit", "out_for_delivery"].includes(s.status) ? ` · ETA ${hhmm(s.eta)}` : ""}</td>
                  <td><Badge status={s.status} delayed={s.delayed && !["delivered", "cancelled"].includes(s.status)} /></td>
                  <td className="px-5"><Link className="text-teal hover:underline" href={`/track/${s.tracking_code}`}><Mono className="text-xs">{s.tracking_code}</Mono></Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="Request a delivery">
        <ShipmentForm pickCustomer={false} onCreated={(c) => { setToast(`${c} created. The depot will receive it shortly.`); list.reload(); }} />
      </Panel>
      {toast && <Toast msg={toast} onClose={() => setToast(null)} />}
    </main>
  );
}
