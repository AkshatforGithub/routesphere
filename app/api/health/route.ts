import { q1 } from "@/lib/db";

export async function GET() {
  const started = Date.now();
  try {
    await q1("SELECT 1");
    return Response.json({ status: "ok", db: "up", dbMs: Date.now() - started });
  } catch {
    return Response.json({ status: "degraded", db: "down" }, { status: 503 });
  }
}
