import { authed } from "@/lib/auth";
import { detectDelays } from "@/lib/eta";
import { route } from "@/lib/http";

export const POST = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  return detectDelays();
});
