import { authed } from "@/lib/auth";
import { startRun } from "@/lib/ai/agent";
import { q } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  return q(`SELECT a.id, a.status, a.proposal, a.result, a.steps, a.created_at, a.decided_at, u.name AS user_name, d.name AS decided_by_name
              FROM agent_runs a JOIN users u ON u.id = a.user_id LEFT JOIN users d ON d.id = a.decided_by ORDER BY a.id DESC LIMIT 10`);
});

export const POST = route(async (req) => startRun(await authed(req, "dispatcher", "admin")));
