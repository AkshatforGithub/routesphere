import { getSetting } from "../settings";
import { hash, ProviderError, retry, withTimeout } from "./util";

/** Sandbox geocoder: deterministic coordinates inside Chicago for any address, with a rate limit and an outage switch. */
const LIMIT_PER_MIN = 30;
let windowStart = 0, used = 0;

async function call(address: string) {
  if ((await getSetting("geocode_mode", "ok")) === "down") throw new ProviderError(503, "geocoder unavailable", true);
  const now = Date.now();
  if (now - windowStart > 60_000) { windowStart = now; used = 0; }
  if (++used > LIMIT_PER_MIN) throw new ProviderError(429, "geocoder rate limit", false);
  const h = hash(address.trim().toLowerCase());
  return { lat: 41.83 + ((h % 10000) / 10000) * 0.14, lng: -87.72 + (((h >>> 8) % 10000) / 10000) * 0.1, provider: "sandbox-geocoder" };
}

export async function geocode(address: string) {
  return retry(() => withTimeout(call(address), 2000, "geocoder"), 3, 100);
}
