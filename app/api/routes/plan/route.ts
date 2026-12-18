import { authed } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { planRoute } from "@/lib/routing";

// Stateless optimizer endpoint: preview a sequence without writing anything.
export const POST = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  return planRoute((await body(req)) as never);
});
