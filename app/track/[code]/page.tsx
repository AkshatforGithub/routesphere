"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import Logo from "@/components/Logo";
import { Badge, Mono } from "@/components/ui";
import { hhmm, useApi } from "@/lib/client";

const FleetMap = dynamic(() => import("@/components/FleetMap"), { ssr: false });

type T = {
  code: string; status: string; recipient: string; windowStart: string; windowEnd: string; eta: string | null; delayed: boolean;
  deliveredAt: string | null; destination: { lat: number; lng: number }; stopsBefore: number | null;
  vehicle: { lat: number; lng: number; updatedAt: string } | null; proof: { recipient_name: string; captured_at: string } | null;
  history: { status: string; at: string }[];
};
const STEPS = ["created", "received", "in_transit", "out_for_delivery", "delivered"];
const LABEL: Record<string, string> = { created: "Order placed", received: "At depot", in_transit: "On the way", out_for_delivery: "Out for delivery", delivered: "Delivered" };

export default function Track() {
  const { code } = useParams<{ code: string }>();
  const t = useApi<T>(`/api/track/${code}`, 20000);
  const d = t.data;
  const reached = d ? Math.max(...d.history.map((h) => STEPS.indexOf(["assigned", "picked_up"].includes(h.status) ? "received" : h.status))) : -1;
  return (
    <main className="mx-auto w-full max-w-[760px] space-y-4 px-4 py-8">
      <Link href="/" className="flex items-center gap-2 font-semibold"><Logo /> RouteSphere tracking</Link>
      {t.error && <p role="alert" className="card px-5 py-4 text-coral">We could not find that tracking code.</p>}
      {d && (
        <>
          <section className="card px-5 py-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="font-mono text-sm text-muted">{d.code}</div>
                <h1 className="mt-1 text-3xl font-semibold">
                  {d.status === "delivered" ? `Delivered at ${hhmm(d.deliveredAt)}` : d.status === "failed" ? "Delivery attempt failed" : d.eta && ["in_transit", "out_for_delivery"].includes(d.status) ? `Arriving around ${hhmm(d.eta)}` : `Window ${hhmm(d.windowStart)}–${hhmm(d.windowEnd)}`}
                </h1>
                <p className="mt-1 text-sm text-muted">For {d.recipient}{d.stopsBefore != null ? ` · ${d.stopsBefore === 0 ? "you are the next stop" : `${d.stopsBefore} stop${d.stopsBefore > 1 ? "s" : ""} before you`}` : ""}</p>
              </div>
              <Badge status={d.status} delayed={d.delayed && d.status !== "delivered"} />
            </div>
            <ol className="mt-5 grid grid-cols-5 gap-1.5" aria-label="Progress">
              {STEPS.map((s, i) => (
                <li key={s}>
                  <div className={`h-1.5 rounded ${i <= reached ? "bg-teal" : "bg-line"}`} />
                  <div className={`mt-2 text-xs ${i <= reached ? "text-fg" : "text-muted"}`}>{LABEL[s]}</div>
                </li>
              ))}
            </ol>
          </section>
          <div className="card h-72 overflow-hidden">
            <FleetMap points={[{ lat: d.destination.lat, lng: d.destination.lng, kind: "dest", label: "Destination" }, ...(d.vehicle ? [{ lat: d.vehicle.lat, lng: d.vehicle.lng, kind: "vehicle" as const, label: "Your driver" }] : [])]} />
          </div>
          {!d.vehicle && d.status !== "delivered" && <p className="text-sm text-muted">The live vehicle position appears when your parcel is out for delivery.</p>}
          {d.proof && <p className="card px-5 py-3 text-sm">Signed for by <strong>{d.proof.recipient_name}</strong>.</p>}
          <section className="card px-5 py-4">
            <h2 className="mb-2 text-sm font-semibold">Updates</h2>
            <ul className="space-y-1 text-sm">{d.history.slice().reverse().map((h, i) => <li key={i} className="flex gap-3"><Mono className="w-12 text-muted">{hhmm(h.at)}</Mono>{h.status.replace(/_/g, " ")}</li>)}</ul>
          </section>
        </>
      )}
    </main>
  );
}
