import { authed } from "@/lib/auth";
import { runAssistant } from "@/lib/ai/assistant";
import { body, log, route } from "@/lib/http";

/** Streams NDJSON events: meta (sources), delta (text), done (final cleaned answer + request id). */
export const POST = route(async (req, _ctx, requestId) => {
  const u = await authed(req);
  const gen = runAssistant(u, await body(req), req.signal);
  const first = await gen.next(); // validation, kill switch and rate limit errors surface as normal JSON errors
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      try {
        if (!first.done) ctrl.enqueue(enc.encode(JSON.stringify(first.value) + "\n"));
        for await (const e of gen) ctrl.enqueue(enc.encode(JSON.stringify(e) + "\n"));
      } catch (e) {
        log("error", "assistant stream failed", { requestId, err: String((e as Error)?.message ?? e) });
        ctrl.enqueue(enc.encode(JSON.stringify({ type: "error", message: "The assistant stopped unexpectedly", requestId }) + "\n"));
      }
      ctrl.close();
    },
    cancel() { void gen.return(undefined); },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
});
