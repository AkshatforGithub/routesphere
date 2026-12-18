import { q1 } from "./db";
import { ApiError, forbidden } from "./http";

export type Role = "dispatcher" | "driver" | "warehouse" | "customer" | "admin";
export type User = {
  id: string;
  name: string;
  role: Role;
  driver_id: string | null;
  customer_id: string | null;
  depot_id: string | null;
};

/** Demo identity: the user id travels in the x-demo-user header. */
export async function getUser(req: Request): Promise<User> {
  const id = req.headers.get("x-demo-user");
  if (!id) throw new ApiError(401, "unauthenticated", "Sign in with a demo account");
  const u = await q1<User>("SELECT id, name, role, driver_id, customer_id, depot_id FROM users WHERE id = $1", [id]);
  if (!u) throw new ApiError(401, "unauthenticated", "Unknown user");
  return u;
}

export function requireRole(u: User, ...roles: Role[]) {
  if (!roles.includes(u.role)) throw forbidden(`This action needs one of: ${roles.join(", ")}`);
}

export async function authed(req: Request, ...roles: Role[]) {
  const u = await getUser(req);
  if (roles.length) requireRole(u, ...roles);
  return u;
}
