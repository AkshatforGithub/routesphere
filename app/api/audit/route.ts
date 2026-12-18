import { authed } from "@/lib/auth";
import { q } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async (req) => {
  await authed(req, "admin");
  return q("SELECT * FROM audit_log ORDER BY id DESC LIMIT 100");
});
