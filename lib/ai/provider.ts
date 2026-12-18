import { createGroq } from "@ai-sdk/groq";
import { streamText } from "ai";

/** Provider boundary: the rest of the app only sees `stream()`. Groq when configured, otherwise a deterministic mock. */
export type StreamOpts = { system: string; prompt: string; maxTokens?: number; signal?: AbortSignal };
export type StreamResult = { chunks: AsyncIterable<string>; done: Promise<{ tokensIn?: number; tokensOut?: number; error?: string }> };
export type Provider = { name: string; model: string; stream(o: StreamOpts): StreamResult };

export function getProvider(): Provider {
  const forced = process.env.AI_PROVIDER;
  if (forced === "fail") return failingProvider;
  if (forced === "mock" || !process.env.GROQ_API_KEY) return mockProvider;
  const model = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
  return {
    name: "groq",
    model,
    stream(o) {
      let error: string | undefined;
      const r = streamText({
        model: groq(model),
        system: o.system,
        prompt: o.prompt,
        maxOutputTokens: o.maxTokens ?? 1200,
        maxRetries: 2,
        timeout: { totalMs: 25_000, firstChunkMs: 12_000 },
        abortSignal: o.signal,
        providerOptions: { groq: { reasoningEffort: "low" } },
        onError: ({ error: e }) => { error = e instanceof Error ? e.message : String(e); },
      });
      return {
        chunks: r.textStream,
        done: (async () => {
          try {
            const u = await r.usage;
            return { tokensIn: u.inputTokens, tokensOut: u.outputTokens, error };
          } catch (e) {
            return { error: error ?? (e instanceof Error ? e.message : String(e)) };
          }
        })(),
      };
    },
  };
}

/**
 * Deterministic provider for tests, demos and outages: restates the cited source lines.
 * The prompt's "Sources:" block is the only input it uses, so its answers are always grounded.
 */
export const mockProvider: Provider = {
  name: "mock",
  model: "mock-grounded-v1",
  stream(o) {
    const text = mockAnswer(o.prompt);
    return {
      chunks: (async function* () {
        for (const w of text.split(/(?<= )/)) {
          if (o.signal?.aborted) return;
          yield w;
        }
      })(),
      done: Promise.resolve({ tokensIn: Math.ceil(o.prompt.length / 4), tokensOut: Math.ceil(text.length / 4) }),
    };
  },
};

export function mockAnswer(prompt: string) {
  const lines = prompt.split("\n").filter((l) => /^\[S\d+\]/.test(l)).slice(0, 4);
  if (!lines.length) return "I do not have records that answer this. Try the Shipments or Fleet screens.";
  return "Here is what the records show:\n" + lines.map((l) => `- ${l.replace(/^(\[S\d+\]) (.*)$/, "$2 $1").replace(/<untrusted>.*?<\/untrusted>/g, "(customer note withheld)")}`).join("\n");
}

/** Simulates a provider outage (AI_PROVIDER=fail): used by tests and incident drills. */
export const failingProvider: Provider = {
  name: "failing",
  model: "outage-drill",
  stream() {
    return {
      chunks: (async function* () {
        throw new Error("provider 503: upstream unavailable");
      })(),
      done: Promise.resolve({ error: "provider 503: upstream unavailable" }),
    };
  },
};
