import { q } from "@/lib/db";
import { route } from "@/lib/http";

// Demo account picker for the login page.
export const GET = route(async () => q("SELECT id, name, role FROM users ORDER BY array_position(ARRAY['dispatcher','driver','warehouse','customer','admin'], role), id"));
