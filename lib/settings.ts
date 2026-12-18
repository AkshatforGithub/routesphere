import { q, q1 } from "./db";

export async function getSetting(key: string, fallback = "") {
  const r = await q1<{ value: string }>("SELECT value FROM settings WHERE key = $1", [key]);
  return r?.value ?? fallback;
}
export async function setSetting(key: string, value: string) {
  await q("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [key, value]);
}
export async function allSettings() {
  const rows = await q<{ key: string; value: string }>("SELECT key, value FROM settings ORDER BY key");
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
