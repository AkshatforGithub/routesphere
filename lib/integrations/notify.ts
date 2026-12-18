import { getSetting } from "../settings";
import { hash, ProviderError, withTimeout } from "./util";

/** Sandbox notification provider. Idempotent on the key: resending a key returns the original message id. */
const delivered = new Map<string, string>();

export async function sendMessage(m: { channel: string; recipient: string; message: string; idempotencyKey: string }) {
  const mode = await getSetting("notify_mode", "ok");
  return withTimeout(
    (async () => {
      if (mode === "down") throw new ProviderError(503, "provider 503: service unavailable", true);
      if (mode === "flaky" && hash(m.idempotencyKey + Date.now()) % 2 === 0) throw new ProviderError(502, "provider 502: bad gateway", true);
      if (!m.recipient) throw new ProviderError(422, "provider 422: missing recipient", false);
      const prior = delivered.get(m.idempotencyKey);
      if (prior) return { providerRef: prior, duplicate: true };
      const ref = `msg-${hash(m.idempotencyKey).toString(36)}`;
      delivered.set(m.idempotencyKey, ref);
      return { providerRef: ref, duplicate: false };
    })(),
    3000,
    "notification provider",
  );
}
