import fs from "node:fs";
import { pool } from "@/lib/db";

export async function resetDb() {
  for (const f of ["db/schema.sql", "db/seed.sql"]) await pool.query(fs.readFileSync(f, "utf8"));
}

/** Builds a Request for calling route handlers directly. */
export function req(method: string, path: string, user?: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (user) headers["x-demo-user"] = user;
  return new Request(`http://test${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
export const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

export const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
