import { z } from "zod";
import { authed } from "@/lib/auth";
import { callTool } from "@/lib/ai/tools";
import { body, route } from "@/lib/http";

// MCP-style tools/call for read-only tools. Write tools only run through an approved agent proposal.
export const POST = route(async (req) => {
  const u = await authed(req);
  const { name, arguments: args } = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) }).parse(await body(req));
  return { content: await callTool(u, name, args) };
});
