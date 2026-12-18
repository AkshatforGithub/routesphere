"use client";
import { useState } from "react";
import { api, ApiFailure } from "@/lib/client";

const CUSTOMERS = [["CUS-LAKE", "Lakeview Pharmacy Group"], ["CUS-HARB", "Harbor Foods"], ["CUS-OAK", "Oak Street Retail"]];
const local = (h: number) => {
  const d = new Date(Date.now() + h * 3600_000);
  d.setMinutes(0, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

/** New shipment order. Server validates everything again; this only gives early hints. */
export default function ShipmentForm({ pickCustomer, onCreated }: { pickCustomer: boolean; onCreated: (code: string) => void }) {
  const [f, setF] = useState({ customerId: "CUS-LAKE", recipient: "", address: "", weightKg: "25", start: local(3), end: local(5), notes: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErrors({}); setMsg(null);
    try {
      const s = await api<{ code: string }>("/api/shipments", { body: {
        ...(pickCustomer ? { customerId: f.customerId } : {}), recipient: f.recipient, address: f.address, weightKg: Number(f.weightKg),
        windowStart: new Date(f.start).toISOString(), windowEnd: new Date(f.end).toISOString(), ...(f.notes ? { notes: f.notes } : {}),
      } });
      onCreated(s.code);
      setF({ ...f, recipient: "", address: "", notes: "" });
    } catch (e) {
      const a = e as ApiFailure;
      if (Array.isArray(a.details)) setErrors(Object.fromEntries((a.details as { path: string; message: string }[]).map((d) => [d.path, d.message])));
      setMsg(a.message);
    } finally { setBusy(false); }
  }

  const err = (k: string) => errors[k] && <p className="mt-1 text-xs text-coral">{errors[k]}</p>;
  return (
    <form onSubmit={submit} className="grid gap-3 px-5 py-4 sm:grid-cols-2" noValidate>
      {pickCustomer && (
        <div className="sm:col-span-2">
          <label className="label" htmlFor="cust">Customer</label>
          <select id="cust" className="input" value={f.customerId} onChange={set("customerId")}>{CUSTOMERS.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
        </div>
      )}
      <div><label className="label" htmlFor="rec">Recipient</label><input id="rec" className="input" value={f.recipient} onChange={set("recipient")} required minLength={2} />{err("recipient")}</div>
      <div><label className="label" htmlFor="wt">Weight (kg)</label><input id="wt" type="number" min="0.1" step="0.1" className="input" value={f.weightKg} onChange={set("weightKg")} />{err("weightKg")}</div>
      <div className="sm:col-span-2"><label className="label" htmlFor="addr">Delivery address</label><input id="addr" className="input" value={f.address} onChange={set("address")} placeholder="e.g. 2140 N Clark St, Chicago" />{err("address")}</div>
      <div className="sm:col-span-2"><label className="label" htmlFor="ws">Window from</label><input id="ws" type="datetime-local" className="input" value={f.start} onChange={set("start")} /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="we">Window to</label><input id="we" type="datetime-local" className="input" value={f.end} onChange={set("end")} />{err("windowEnd")}</div>
      <div className="sm:col-span-2"><label className="label" htmlFor="notes">Delivery notes</label><textarea id="notes" className="input" rows={2} maxLength={500} value={f.notes} onChange={set("notes")} /></div>
      {msg && <p role="alert" className="text-sm text-coral sm:col-span-2">{msg}</p>}
      <div className="sm:col-span-2"><button className="btn btn-primary" disabled={busy}>{busy ? "Creating…" : "Create shipment"}</button></div>
    </form>
  );
}
