import { authed } from "@/lib/auth";
import { q, q1 } from "@/lib/db";
import { route } from "@/lib/http";

// AI observability: recent calls (metadata only, no prompt text) and rolled-up latency, cost and fallback rates.
export const GET = route(async (req) => {
  await authed(req, "admin");
  const [stats, recent, feedback] = await Promise.all([
    q1(`SELECT count(*)::int AS calls, round(avg(latency_ms))::int AS avg_ms,
               percentile_disc(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95_ms,
               COALESCE(sum(tokens_in), 0)::int AS tokens_in, COALESCE(sum(tokens_out), 0)::int AS tokens_out,
               count(*) FILTER (WHERE status = 'fallback')::int AS fallbacks, count(*) FILTER (WHERE status = 'blocked')::int AS blocked,
               count(*) FILTER (WHERE status = 'error')::int AS errors
          FROM ai_requests WHERE created_at > now() - interval '24 hours'`),
    q("SELECT id, correlation_id, user_id, prompt_version, provider, model, status, latency_ms, tokens_in, tokens_out, source_count, error, created_at FROM ai_requests ORDER BY id DESC LIMIT 30"),
    q1("SELECT count(*)::int AS total, count(*) FILTER (WHERE helpful)::int AS helpful FROM ai_feedback"),
  ]);
  return { stats, recent, feedback };
});
