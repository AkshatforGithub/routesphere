import { authed } from "@/lib/auth";
import { body, route } from "@/lib/http";
import { createShipment, listShipments } from "@/lib/shipments";

export const GET = route(async (req) => {
  const u = await authed(req);
  return listShipments(u, Object.fromEntries(new URL(req.url).searchParams));
});

export const POST = route(async (req) => {
  const u = await authed(req);
  return Response.json(await createShipment(u, await body(req)), { status: 201 });
});
