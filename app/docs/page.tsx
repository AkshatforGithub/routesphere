import Link from "next/link";
import Logo from "@/components/Logo";
import { operations } from "@/lib/openapi";

export const metadata = { title: "RouteSphere API" };

const COLORS: Record<string, string> = { get: "#5b8def", post: "#2bd4b4", put: "#f5a524" };

export default function Docs() {
  const tags = [...new Set(operations.map((o) => o.tag))];
  return (
    <main className="mx-auto w-full max-w-[1100px] px-4 py-8">
      <Link href="/" className="mb-6 flex items-center gap-2 font-semibold"><Logo /> RouteSphere</Link>
      <h1 className="text-3xl font-semibold">API reference</h1>
      <p className="mt-2 max-w-3xl text-sm text-dim">
        REST over JSON. Send the demo account id in the <code className="font-mono text-teal">x-demo-user</code> header. Every response has an
        <code className="font-mono text-teal"> x-request-id</code>; errors look like <code className="font-mono">{"{ error: { code, message, details }, requestId }"}</code>.
        Machine-readable spec: <a className="text-teal underline" href="/api/openapi">/api/openapi</a>. Postman collection: <code className="font-mono">docs/routesphere.postman_collection.json</code>.
      </p>
      {tags.map((t) => (
        <section key={t} className="mt-8">
          <h2 className="mb-3 text-lg font-semibold">{t}</h2>
          <div className="card divide-y divide-soft">
            {operations.filter((o) => o.tag === t).map((o) => (
              <details key={o.method + o.path} className="px-5 py-3">
                <summary className="flex cursor-pointer flex-wrap items-center gap-3">
                  <span className="w-12 font-mono text-xs font-medium uppercase" style={{ color: COLORS[o.method] }}>{o.method}</span>
                  <span className="font-mono text-sm">{o.path}</span>
                  <span className="text-sm text-muted">{o.summary}</span>
                </summary>
                <div className="mt-3 space-y-2 pl-15 text-sm">
                  {o.roles && <p className="text-dim">Roles: {o.roles}</p>}
                  {o.headers && <p className="text-dim">Headers: {o.headers.join(", ")}</p>}
                  {o.query && <p className="text-dim">Query: {o.query.join(", ")}</p>}
                  {o.body !== undefined && <pre className="overflow-x-auto rounded bg-deep p-3 font-mono text-xs text-dim">{JSON.stringify(o.body, null, 2)}</pre>}
                  {o.responses && <ul className="text-xs text-muted">{Object.entries(o.responses).map(([k, v]) => <li key={k}><span className="font-mono text-fg">{k}</span> {v}</li>)}</ul>}
                </div>
              </details>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
