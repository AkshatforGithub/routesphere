export class ProviderError extends Error {
  constructor(public status: number, message: string, public retryable: boolean) {
    super(message);
  }
}

export async function withTimeout<T>(p: Promise<T>, ms: number, label = "provider"): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new ProviderError(504, `${label} timed out after ${ms} ms`, true)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(t);
  }
}

/** Bounded retries with exponential backoff; only retryable provider errors are retried. */
export async function retry<T>(fn: () => Promise<T>, attempts = 3, baseMs = 150): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!(e instanceof ProviderError) || !e.retryable || i === attempts - 1) break;
      await new Promise((r) => setTimeout(r, baseMs * 2 ** i));
    }
  }
  throw last;
}

export function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}
