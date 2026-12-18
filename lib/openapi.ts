/** OpenAPI 3.1 description of the RouteSphere API (served at /api/openapi, rendered at /docs). */
type Op = { method: string; path: string; tag: string; summary: string; roles?: string; body?: unknown; params?: string[]; query?: string[]; responses?: Record<string, string>; headers?: string[] };

const ok = { "200": "OK" };
const ops: Op[] = [
  { method: "get", path: "/api/health", tag: "Ops", summary: "Liveness and database readiness", responses: { "200": "ok", "503": "database down" } },
  { method: "get", path: "/api/me", tag: "Ops", summary: "Current demo user" },
  { method: "get", path: "/api/users", tag: "Ops", summary: "Demo accounts for the login screen" },

  { method: "get", path: "/api/shipments", tag: "Shipments", summary: "List shipments visible to the caller (paginated)", query: ["status", "depot", "q", "delayed", "page", "pageSize"] },
  { method: "post", path: "/api/shipments", tag: "Shipments", summary: "Create a shipment order (geocodes the address if no coordinates)", roles: "customer, warehouse, dispatcher, admin",
    body: { recipient: "Lakeview Pharmacy #11", address: "2400 N Clark St, Chicago", weightKg: 42, windowStart: "2026-12-18T15:00:00Z", windowEnd: "2026-12-18T17:00:00Z", notes: "Dock 2" },
    responses: { "201": "created", "400": "invalid input", "503": "geocoder unavailable" } },
  { method: "get", path: "/api/shipments/{id}", tag: "Shipments", summary: "Shipment with history, proof and label (404 if not visible)", params: ["id"] },
  { method: "post", path: "/api/shipments/{id}/receive", tag: "Shipments", summary: "Receive inbound or returned shipment at the depot", roles: "warehouse, dispatcher, admin", params: ["id"], responses: { "200": "received", "409": "invalid transition" } },
  { method: "post", path: "/api/shipments/{id}/cancel", tag: "Shipments", summary: "Cancel before it leaves the depot", roles: "warehouse, dispatcher, admin", params: ["id"] },
  { method: "post", path: "/api/shipments/{id}/load", tag: "Shipments", summary: "Warehouse loading scan (assigned -> picked_up)", roles: "warehouse, admin", params: ["id"] },
  { method: "post", path: "/api/shipments/{id}/unassign", tag: "Dispatch", summary: "Return an assigned shipment to the dispatch queue", roles: "dispatcher, admin", params: ["id"] },
  { method: "post", path: "/api/shipments/{id}/label", tag: "Integrations", summary: "Create a sandbox carrier label; same Idempotency-Key returns the same label", roles: "warehouse, dispatcher, admin", params: ["id"], headers: ["Idempotency-Key"], responses: { "201": "created", "200": "replayed", "409": "key used for another shipment" } },
  { method: "post", path: "/api/shipments/{id}/proof", tag: "Delivery", summary: "Proof of delivery (signature + optional photo); delivers and advances the route", roles: "driver (own route)", params: ["id"],
    body: { recipientName: "Front desk", signature: "data:image/png;base64,...", photo: "data:image/jpeg;base64,..." }, responses: { "200": "delivered", "409": "not the current stop" } },
  { method: "post", path: "/api/shipments/{id}/fail", tag: "Delivery", summary: "Failed delivery attempt with reason", roles: "driver (own route)", params: ["id"], body: { reason: "Business closed" } },

  { method: "post", path: "/api/dispatch/assign", tag: "Dispatch", summary: "Assign received shipments to a vehicle and driver; sequences the route. Locks rows, so concurrent assignment yields one 200 and one 409.", roles: "dispatcher, admin",
    body: { shipmentIds: [14, 15], vehicleId: "VAN-07", driverId: "DRV-2", expectedVersions: { "14": 2 } }, responses: { "200": "route id and plan", "409": "capacity, maintenance, busy driver, stale version or wrong status" } },
  { method: "post", path: "/api/routes/plan", tag: "Dispatch", summary: "Optimizer preview: sequence stops with capacity and time windows (no writes)", roles: "dispatcher, admin",
    body: { start: { lat: 41.94, lng: -87.655 }, startTime: 1797600000000, capacityKg: 900, stops: [{ id: 1, lat: 41.95, lng: -87.64, weightKg: 40, windowStart: 1797600000000, windowEnd: 1797607200000 }] } },
  { method: "get", path: "/api/routes", tag: "Dispatch", summary: "Open routes with stops and latest vehicle position (scoped by role)", query: ["all"] },
  { method: "post", path: "/api/routes/{id}/start", tag: "Delivery", summary: "Driver starts a fully loaded route", roles: "driver (own route)", params: ["id"] },
  { method: "post", path: "/api/eta/check", tag: "Tracking", summary: "Recompute ETAs, flag delays, queue one notification per shipment window", roles: "dispatcher, admin" },

  { method: "post", path: "/api/gps/events", tag: "Tracking", summary: "Ingest GPS events (batch). Duplicates ignored, late events kept without moving the position, impossible points rejected.", roles: "driver (own vehicle), dispatcher, admin",
    body: { events: [{ eventId: "VAN-12-1797600000", vehicleId: "VAN-12", lat: 41.93, lng: -87.65, speedKmh: 30, recordedAt: "2026-12-18T15:00:00Z" }] },
    responses: { "200": "per-event outcome: accepted | late | duplicate | rejected (reason)" } },
  { method: "post", path: "/api/gps/simulate", tag: "Tracking", summary: "Simulated feed tick; optional duplicate/outOfOrder/badPoint injection", roles: "dispatcher, admin", body: { duplicate: true, outOfOrder: true, badPoint: true } },
  { method: "get", path: "/api/gps/recent", tag: "Tracking", summary: "Recent fleet GPS events", roles: "dispatcher, admin" },
  { method: "get", path: "/api/vehicles/{id}/history", tag: "Tracking", summary: "Location history (audited)", roles: "dispatcher, admin", params: ["id"], query: ["hours"] },
  { method: "get", path: "/api/track/{code}", tag: "Tracking", summary: "Public tracking: status, ETA, history; vehicle position only while out for delivery, rounded", params: ["code"] },

  { method: "get", path: "/api/vehicles", tag: "Fleet", summary: "Vehicles with status, service due, route and position", roles: "dispatcher, admin, warehouse" },
  { method: "get", path: "/api/drivers", tag: "Fleet", summary: "Drivers and their open route", roles: "dispatcher, admin" },
  { method: "get", path: "/api/maintenance", tag: "Fleet", summary: "Maintenance records", roles: "dispatcher, admin" },
  { method: "post", path: "/api/maintenance", tag: "Fleet", summary: "Schedule maintenance, optionally taking the vehicle off the road", roles: "admin", body: { vehicleId: "VAN-07", kind: "service", scheduledFor: "2026-12-20", takeOffRoad: false } },
  { method: "post", path: "/api/maintenance/{id}/complete", tag: "Fleet", summary: "Complete work; returns vehicle to service, resets service due", roles: "admin", params: ["id"], body: { cost: 410 } },

  { method: "get", path: "/api/notifications", tag: "Integrations", summary: "Notification outbox", roles: "dispatcher, admin" },
  { method: "post", path: "/api/notifications/process", tag: "Integrations", summary: "Send due messages (retries with exponential backoff, dead after 4 attempts)", roles: "dispatcher, admin" },
  { method: "post", path: "/api/notifications/{id}/retry", tag: "Integrations", summary: "Requeue a dead message", roles: "admin", params: ["id"] },
  { method: "get", path: "/api/settings", tag: "Integrations", summary: "Runtime switches", roles: "dispatcher, admin" },
  { method: "put", path: "/api/settings", tag: "Integrations", summary: "Change failure injection, AI kill switch, prompt version", roles: "admin", body: { notify_mode: "flaky", geocode_mode: "ok", ai_enabled: "true", assistant_prompt: "ops-assistant@v2" } },
  { method: "get", path: "/api/analytics", tag: "Ops", summary: "KPIs, status and depot breakdown, GPS quality, route load", roles: "dispatcher, admin" },
  { method: "get", path: "/api/audit", tag: "Ops", summary: "Audit log", roles: "admin" },

  { method: "post", path: "/api/ai/ask", tag: "AI", summary: "Streaming assistant (NDJSON: meta with sources, delta text, done with cleaned answer and citations). Role-scoped retrieval; falls back to records when the provider is down.", roles: "any signed-in user",
    body: { question: "Which shipments are delayed?", history: [] }, responses: { "200": "application/x-ndjson stream", "400": "invalid input", "429": "rate limited (30 per 10 min)", "503": "assistant switched off" } },
  { method: "post", path: "/api/ai/feedback", tag: "AI", summary: "Rate an answer or send a correction", body: { aiRequestId: 1, helpful: false, correction: "SHP-10467 is on TRK-03" } },
  { method: "get", path: "/api/ai/requests", tag: "AI", summary: "AI observability: latency, tokens, fallbacks, feedback (metadata only)", roles: "admin" },
  { method: "get", path: "/api/ai/tools", tag: "AI", summary: "Tool catalog (MCP-style tools/list) with JSON schemas and scopes" },
  { method: "post", path: "/api/ai/tools/call", tag: "AI", summary: "Call a read-only tool (MCP-style tools/call); write tools are refused here", body: { name: "get_delayed_shipments", arguments: { limit: 3 } } },
  { method: "get", path: "/api/ai/agent", tag: "AI", summary: "Recent delay-triage runs", roles: "dispatcher, admin" },
  { method: "post", path: "/api/ai/agent", tag: "AI", summary: "Start a delay-triage run (stops at awaiting_approval)", roles: "dispatcher, admin" },
  { method: "post", path: "/api/ai/agent/{id}/decision", tag: "AI", summary: "Approve (executes each action once) or reject a proposal", roles: "dispatcher, admin", params: ["id"], body: { approve: true } },
];

export function openapi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const o of ops) {
    const parameters = [
      ...(o.params ?? []).map((n) => ({ name: n, in: "path", required: true, schema: { type: "string" } })),
      ...(o.query ?? []).map((n) => ({ name: n, in: "query", required: false, schema: { type: "string" } })),
      ...(o.headers ?? []).map((n) => ({ name: n, in: "header", required: true, schema: { type: "string" } })),
    ];
    (paths[o.path] ??= {})[o.method] = {
      tags: [o.tag],
      summary: o.summary,
      description: o.roles ? `Roles: ${o.roles}` : undefined,
      security: o.path.startsWith("/api/track") || ["/api/health", "/api/users"].includes(o.path) ? [] : [{ demoUser: [] }],
      parameters: parameters.length ? parameters : undefined,
      requestBody: o.body ? { required: true, content: { "application/json": { example: o.body } } } : undefined,
      responses: Object.fromEntries(Object.entries({ ...ok, ...(o.responses ?? {}), "401": "no demo user", "403": "role not allowed" }).map(([k, v]) => [k, { description: v, content: k >= "400" ? { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } : undefined }])),
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "RouteSphere API",
      version: "1.0.0",
      description: "Fleet, shipment, dispatch and delivery tracking. Every response carries an x-request-id header; errors use one shape.",
    },
    servers: [{ url: "/" }],
    components: {
      securitySchemes: { demoUser: { type: "apiKey", in: "header", name: "x-demo-user", description: "Demo account id, e.g. u-dispatch" } },
      schemas: {
        Error: {
          type: "object",
          properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, details: {} } }, requestId: { type: "string" } },
        },
      },
    },
    paths,
  };
}

export const operations = ops;
