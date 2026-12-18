"use client";
import type { ReactNode } from "react";

const STATUS: Record<string, { label: string; color: string }> = {
  created: { label: "Created", color: "#8fa3ad" },
  received: { label: "At depot", color: "#b7c6cd" },
  assigned: { label: "Assigned", color: "#5b8def" },
  picked_up: { label: "Loaded", color: "#5b8def" },
  in_transit: { label: "In transit", color: "#2bd4b4" },
  out_for_delivery: { label: "Out for delivery", color: "#2bd4b4" },
  delivered: { label: "Delivered", color: "#7fb77e" },
  failed: { label: "Failed", color: "#ff6b5e" },
  cancelled: { label: "Cancelled", color: "#8fa3ad" },
  planned: { label: "Planned", color: "#5b8def" },
  active: { label: "Active", color: "#2bd4b4" },
  completed: { label: "Completed", color: "#7fb77e" },
  maintenance: { label: "Maintenance", color: "#f5a524" },
  queued: { label: "Queued", color: "#5b8def" },
  sent: { label: "Sent", color: "#7fb77e" },
  dead: { label: "Dead", color: "#ff6b5e" },
  accepted: { label: "ok", color: "#7fb77e" },
  late: { label: "late", color: "#f5a524" },
  rejected: { label: "rejected", color: "#ff6b5e" },
  awaiting_approval: { label: "Needs approval", color: "#f5a524" },
  running: { label: "Running", color: "#5b8def" },
};

export function Badge({ status, delayed }: { status: string; delayed?: boolean }) {
  const s = delayed ? { label: "Delayed", color: "#f5a524" } : STATUS[status] ?? { label: status, color: "#8fa3ad" };
  return (
    <span className="inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs" style={{ border: `1px solid ${s.color}`, color: s.color }}>
      {s.label}
    </span>
  );
}

export function Kpi({ label, value, tone }: { label: string; value: ReactNode; tone?: string }) {
  return (
    <div className="bg-ink px-6 py-4">
      <div className="text-xs uppercase tracking-[0.08em] text-muted">{label}</div>
      <div className="mt-1.5 font-mono text-[28px] leading-tight" style={{ color: tone }}>{value}</div>
    </div>
  );
}

export function Panel({ title, action, children, className = "" }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card flex flex-col ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-6 text-sm text-muted">{children}</p>;
}

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return <p role="alert" className="mx-5 my-3 rounded border border-coral/60 px-3 py-2 text-sm text-coral">{error}</p>;
}

export function Toast({ msg, kind = "ok", onClose }: { msg: string | null; kind?: "ok" | "err"; onClose: () => void }) {
  if (!msg) return null;
  return (
    <div role="status" className={`fixed bottom-4 left-1/2 z-[1200] -translate-x-1/2 rounded-md border px-4 py-2.5 text-sm shadow-lg ${kind === "ok" ? "border-teal/60 bg-panel text-fg" : "border-coral/70 bg-panel text-coral"}`}>
      {msg}
      <button type="button" onClick={onClose} className="ml-3 text-muted hover:text-fg" aria-label="Dismiss">×</button>
    </div>
  );
}

export const Mono = ({ children, className = "" }: { children: ReactNode; className?: string }) => <span className={`font-mono ${className}`}>{children}</span>;
