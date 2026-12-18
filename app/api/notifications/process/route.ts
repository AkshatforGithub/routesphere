import { authed } from "@/lib/auth";
import { route } from "@/lib/http";
import { processDue } from "@/lib/notifications";

export const POST = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  return { results: await processDue() };
});
