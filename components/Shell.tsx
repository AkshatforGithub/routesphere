"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import Logo from "./Logo";
import Assistant from "./Assistant";
import { getDemoUser, setDemoUser, type DemoUser } from "@/lib/client";

const NAV: Record<DemoUser["role"], { href: string; label: string }[]> = {
  dispatcher: [{ href: "/app", label: "Dispatch" }, { href: "/app/shipments", label: "Shipments" }, { href: "/app/fleet", label: "Fleet" }, { href: "/app/analytics", label: "Analytics" }],
  driver: [{ href: "/app", label: "My route" }],
  warehouse: [{ href: "/app", label: "Dock" }, { href: "/app/shipments", label: "Shipments" }],
  customer: [{ href: "/app", label: "My shipments" }],
  admin: [{ href: "/app", label: "Operations" }, { href: "/app/fleet", label: "Fleet" }, { href: "/app/shipments", label: "Shipments" }, { href: "/app/analytics", label: "Analytics" }],
};

const Ctx = createContext<DemoUser | null>(null);
export const useUser = () => useContext(Ctx)!;

export default function Shell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [user, setUser] = useState<DemoUser | null>(null);
  const [assist, setAssist] = useState(false);
  const [clock, setClock] = useState("");
  useEffect(() => {
    const u = getDemoUser();
    if (!u) router.replace("/");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    else setUser(u);
    const tick = () => setClock(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }));
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, [router]);
  if (!user) return null;
  return (
    <Ctx.Provider value={user}>
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-4 py-3 sm:px-6">
        <Link href="/app" className="flex items-center gap-2.5 text-base font-semibold tracking-wide">
          <Logo /> RouteSphere
        </Link>
        <nav className="flex flex-wrap gap-1" aria-label="Main">
          {NAV[user.role].map((n) => {
            const on = n.href === "/app" ? path === "/app" : path.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined} className={`rounded-md px-3 py-2 text-sm ${on ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-3 text-muted">
          <span className="hidden font-mono text-xs sm:inline">{clock}</span>
          <button type="button" className="btn" onClick={() => setAssist((a) => !a)} aria-expanded={assist}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /></svg>
            Assistant
          </button>
          <span className="rounded-md border border-line px-2.5 py-1.5 text-sm text-fg">
            <span className="capitalize text-muted">{user.role}</span> · {user.name}
          </span>
          <button type="button" className="text-sm hover:text-fg" onClick={() => { setDemoUser(null); router.push("/"); }}>Sign out</button>
        </div>
      </header>
      <div className="flex flex-1 flex-col">{children}</div>
      <Assistant open={assist} onClose={() => setAssist(false)} />
    </Ctx.Provider>
  );
}
