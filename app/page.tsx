"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Logo from "@/components/Logo";
import { api, setDemoUser, type DemoUser } from "@/lib/client";

const ROLE_INFO: Record<string, string> = {
  dispatcher: "Live map, dispatch queue, route planning, delay triage",
  driver: "Today's stops, start route, proof of delivery",
  warehouse: "Receive inbound, load vehicles, print labels",
  customer: "Place orders and track deliveries",
  admin: "Fleet, maintenance, integrations and AI controls",
};

export default function Login() {
  const router = useRouter();
  const [users, setUsers] = useState<DemoUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<DemoUser[]>("/api/users").then(setUsers).catch((e) => setError(e.message));
  }, []);
  const pick = (u: DemoUser) => {
    setDemoUser(u);
    router.push("/app");
  };
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-[720px]">
        <div className="mb-8 flex items-center gap-3">
          <Logo size={30} />
          <div>
            <h1 className="text-2xl font-semibold tracking-wide">RouteSphere</h1>
            <p className="text-sm text-muted">Fleet, dispatch and delivery tracking</p>
          </div>
        </div>
        <div className="card">
          <div className="border-b border-line px-5 py-3">
            <h2 className="text-[15px] font-semibold">Sign in with a demo account</h2>
          </div>
          {error && <p role="alert" className="px-5 py-4 text-sm text-coral">{error}</p>}
          <ul>
            {users.map((u) => (
              <li key={u.id} className="border-b border-soft last:border-0">
                <button type="button" onClick={() => pick(u)} className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5 text-left hover:bg-raised">
                  <span className="w-28 font-mono text-xs uppercase tracking-[0.08em] text-teal">{u.role}</span>
                  <span className="min-w-40 font-medium">{u.name}</span>
                  <span className="flex-1 text-sm text-muted">{ROLE_INFO[u.role]}</span>
                </button>
              </li>
            ))}
            {!users.length && !error && <li className="px-5 py-4 text-sm text-muted">Loading accounts…</li>}
          </ul>
        </div>
        <p className="mt-4 text-sm text-muted">
          Tracking a parcel? Open <span className="font-mono text-dim">/track/&lt;code&gt;</span>. API reference: <a className="text-teal underline" href="/docs">/docs</a>
        </p>
      </div>
    </main>
  );
}
