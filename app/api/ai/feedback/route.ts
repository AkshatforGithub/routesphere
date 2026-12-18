import { authed } from "@/lib/auth";
import { feedback } from "@/lib/ai/assistant";
import { body, route } from "@/lib/http";

export const POST = route(async (req) => feedback(await authed(req), await body(req)));
