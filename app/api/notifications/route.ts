import { authed } from "@/lib/auth";
import { q } from "@/lib/db";
import { route } from "@/lib/http";

export const GET = route(async (req) => {
  await authed(req, "dispatcher", "admin");
  return q(`SELECT n.id, n.channel, n.recipient, n.message, n.status, n.attempts, n.next_attempt_at, n.last_error, n.provider_ref,
                   n.idempotency_key, n.created_at, n.sent_at, s.code AS shipment_code
              FROM notifications n LEFT JOIN shipments s ON s.id = n.shipment_id ORDER BY n.id DESC LIMIT 50`);
});
