import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new ApiError(404, "not_found", `${what} not found`);
export const forbidden = (msg = "You do not have access to this resource") => new ApiError(403, "forbidden", msg);
export const conflict = (msg: string, details?: unknown) => new ApiError(409, "conflict", msg, details);
export const badRequest = (msg: string, details?: unknown) => new ApiError(400, "invalid_input", msg, details);

export function log(level: "info" | "warn" | "error", msg: string, extra: Record<string, unknown> = {}) {
  const line = JSON.stringify({ level, msg, at: new Date().toISOString(), ...extra });
  if (level === "error") console.error(line);
  else if (process.env.NODE_ENV !== "test") console.log(line);
}

type Handler<C> = (req: Request, ctx: C, requestId: string) => Promise<Response | unknown>;

/** Wraps a route handler: request ids, consistent error shape, no stack traces to clients. */
export function route<C = unknown>(fn: Handler<C>) {
  return async (req: Request, ctx: C) => {
    const requestId = req.headers.get("x-request-id") || crypto.randomUUID();
    const started = Date.now();
    try {
      const out = await fn(req, ctx, requestId);
      const res = out instanceof Response ? out : Response.json(out);
      res.headers.set("x-request-id", requestId);
      return res;
    } catch (e) {
      const { status, body } = toError(e);
      const lvl = status >= 500 ? "error" : "warn";
      log(lvl, "request failed", {
        requestId, method: req.method, path: new URL(req.url).pathname, status, code: body.code,
        ms: Date.now() - started, ...(status >= 500 ? { err: String((e as Error)?.message ?? e) } : {}),
      });
      return Response.json({ error: body, requestId }, { status, headers: { "x-request-id": requestId } });
    }
  };
}

function toError(e: unknown): { status: number; body: { code: string; message: string; details?: unknown } } {
  if (e instanceof ApiError) return { status: e.status, body: { code: e.code, message: e.message, details: e.details } };
  if (e instanceof ZodError)
    return {
      status: 400,
      body: { code: "invalid_input", message: "Invalid input", details: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
    };
  const pg = e as { code?: string; message?: string };
  if (pg?.code === "23514" && pg.message?.startsWith("invalid status transition"))
    return { status: 409, body: { code: "invalid_transition", message: pg.message } };
  if (pg?.code === "23514") return { status: 400, body: { code: "constraint_violation", message: "Value breaks a data rule" } };
  if (pg?.code === "23505") return { status: 409, body: { code: "duplicate", message: "Already exists" } };
  if (pg?.code === "23503") return { status: 400, body: { code: "bad_reference", message: "Referenced record does not exist" } };
  if (e instanceof SyntaxError) return { status: 400, body: { code: "invalid_json", message: "Body must be valid JSON" } };
  return { status: 500, body: { code: "internal", message: "Something went wrong" } };
}

export async function body(req: Request): Promise<unknown> {
  const text = await req.text();
  return text ? JSON.parse(text) : {};
}
