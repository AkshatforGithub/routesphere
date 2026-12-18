import { authed } from "@/lib/auth";
import { toolCatalog } from "@/lib/ai/tools";
import { route } from "@/lib/http";

// MCP-style tools/list: names, descriptions, JSON schemas and scopes.
export const GET = route(async (req) => {
  await authed(req);
  return { tools: toolCatalog() };
});
