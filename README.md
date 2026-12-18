# RouteSphere

Fleet, shipment, dispatch and real-time delivery tracking for dispatchers, drivers, warehouse operators, customers and fleet administrators.

**Live:** https://routesphere-nine.vercel.app

## Stack

- Next.js 16 (App Router, TypeScript, Tailwind CSS): UI and REST API (route handlers)
- PostgreSQL on Neon through `pg`, with schema constraints and a trigger that enforces the shipment state machine
- Leaflet + OpenStreetMap for maps
- AI SDK with Groq (`openai/gpt-oss-120b`) for the assistant; a deterministic provider answers when no key is set
- Vitest for unit, API, concurrency and evaluation tests

## Run locally

```bash
npm install
cp .env.example .env.local      # set DATABASE_URL; GROQ_API_KEY is optional
npm run db:setup                # applies db/schema.sql and db/seed.sql (also resets demo data)
npm run dev                     # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | All tests (routing, shipments, dispatch, GPS, integrations, AI, evals) |
| `npm run eval` | Assistant evaluation on `evals/cases.json`, writes `evals/results/latest.json` |
| `npm run db:seed` | Regenerates `db/seed.sql` (times are relative to `now()`) |
| `npm run docs:api` | Writes `docs/openapi.json` and the Postman collection |
| `npm run build` | Production build |

## Demo accounts

Pick one on the sign-in page. The account id travels in the `x-demo-user` header.

| Account | Role | Home screen |
|---|---|---|
| Maya Rao (`u-dispatch`) | Dispatcher | Live map, dispatch queue with optimizer preview, routes, GPS stream, delay triage agent |
| Sam Okafor (`u-driver`) | Driver | Route 1 on VAN-12: current stop, signature + photo proof of delivery, failed attempts |
| Diego Ruiz (`u-driver2`) | Driver | Route 2 on TRK-03 |
| Ken Ito (`u-warehouse`) | Warehouse (Depot North) | Receive inbound and returns, loading scans, shipping labels, new shipments |
| Lakeview Pharmacy (`u-customer`) | Customer | Own shipments, delivery requests, tracking links |
| Ava Chen (`u-admin`) | Fleet admin | Integration switches, notification queue, AI controls and observability, audit log, maintenance |

Public tracking needs no account: `/track/<tracking code>` (codes are listed on the customer screen).

## What it does

### Shipments and dispatch
- **Lifecycle:** created → received → assigned → picked up → in transit → out for delivery → delivered / failed (→ received again). Allowed moves live in `status_transitions`; a database trigger rejects anything else, even raw SQL. Every change is written to `shipment_events`.
- **Assignment** (`POST /api/dispatch/assign`) locks the vehicle, driver and shipment rows in one transaction. It checks vehicle status, overdue service, one open route per driver and vehicle, depot, capacity and optional expected versions. Two dispatchers racing for the same shipment get one success and one `409`.
- **Route optimizer** (`lib/routing.ts`): capacity first (earliest deadline), then a time-window-aware nearest neighbour, then 2-opt improvements that never add lateness. It returns stop order, arrival times, minutes late per stop and anything that did not fit. The test suite benchmarks it against input order and a brute-force optimum.
- **Driver flow:** a route starts only when every shipment is loaded. The first stop goes out for delivery; proof of delivery (name, signature, optional photo) or a failed attempt moves on to the next stop, and the route completes on its own.

### Tracking and ETA
- **GPS ingestion** (`POST /api/gps/events`): every event id is stored once. Events older than the latest position are kept in history as `late` but never move the vehicle backwards. Out-of-range points, `0,0`, future timestamps, impossible speeds and jumps faster than 160 km/h are rejected with a reason.
- **Latest position** is a projection (`vehicle_positions`) that only moves forward in recorded time, behind a per-vehicle advisory lock.
- **ETA** comes from the remaining stops (road factor, average speed, service time, window opening). The delay check flags late shipments and queues one customer notification per shipment window.
- **Simulator:** "Simulate GPS tick" moves every active vehicle toward its current stop. "Inject bad events" adds a duplicate, an out-of-order and an impossible point each tick.
- **Location privacy:** vehicle history is dispatcher/admin only and every read is audited. Public tracking shows the vehicle only while that shipment is out for delivery, rounded to about 100 m.

### Warehouse, fleet and integrations
- Receiving, loading scans, returns and cancellations.
- Sandbox carrier labels with a required `Idempotency-Key`: a retry returns the same label.
- Vehicles, service due dates and maintenance records. Completing work returns a vehicle to service.
- Notification outbox: sent with timeouts, retried with exponential backoff (10 s, 20 s, 40 s), marked dead after 4 attempts. Admins can requeue dead messages.
- Sandbox geocoder with a rate limit, retries and an outage switch. When it is down, orders return a safe `503` asking for coordinates.
- Admin switches put the notification provider in `ok` / `flaky` / `down` and the geocoder in `ok` / `down`.

### Access rules
Enforced on the server for every API call: customers see only their own shipments, drivers only their route, warehouse staff only their depot. Write actions check the role, and shipments outside your scope answer `404`.

### AI
- **Assistant** (`POST /api/ai/ask`, the Assistant button on every screen):
  - Streams NDJSON with sources, answer text, and a final cleaned answer with valid citations.
  - Retrieval runs on the same visibility rules as the API. Customer-written notes are wrapped as untrusted data, and contact details are redacted.
  - Requests for prompts, contact details or SQL-like actions are refused.
  - If the provider fails, it answers from the matching records instead. Users can cancel, rate an answer and send corrections.
- **Prompts are versioned** in `prompts/ops-assistant.ts` (owner, date, rationale). Admins pin or roll back the version at runtime, and the admin switch or `AI_DISABLED=true` turns the assistant off without affecting anything else.
- **Delay triage agent** (`lib/ai/agent.ts`): an explicit state machine (load → analyze → propose → awaiting approval → execute).
  - Each step is checkpointed with a bounded step budget.
  - Its tools come from an allowlist with JSON schemas (`GET /api/ai/tools`).
  - It tests a "move this stop next" what-if and proposes re-sequencing or a customer notification.
  - A dispatcher approves or rejects, and the approval is audited. Each action runs once under its own idempotency key, and concurrent approvals yield one execution.
- **Observability:** each call logs correlation id, prompt version, provider, status, latency, tokens and source count, but no prompt text. The admin screen shows averages, p95, fallbacks, blocks and feedback.
- **Evals:** `evals/cases.json` checks retrieval recall, cross-tenant leakage, refusals and citation validity, with thresholds that fail the run.

### Failure drills
| Drill | How |
|---|---|
| Notification outage | Admin → Notification provider `down`, then Process queue: retries with backoff, then dead; switch back and Requeue |
| Geocoder outage | Admin → Geocoder `down`, create a shipment without coordinates |
| Bad GPS feed | Dispatcher → tick "Inject bad events" and Simulate GPS tick; see the GPS stream and Fleet → Location history |
| AI provider outage | `AI_PROVIDER=fail npm run dev`: answers fall back to records |
| AI kill switch | Admin → AI assistant `false`: the assistant returns `503`, every other screen works |
| Prompt rollback | Admin → Assistant prompt version `v1` |

Every response carries `x-request-id`; errors use `{ error: { code, message, details }, requestId }`, and failures are logged as structured JSON with the same id.

## API

- Reference page: `/docs`
- OpenAPI 3.1: `/api/openapi` (also `docs/openapi.json`)
- Postman: `docs/routesphere.postman_collection.json`
- Health: `GET /api/health`

## Project layout

```
app/api/…          route handlers (shipments, dispatch, routes, gps, eta, track, fleet, notifications, ai, …)
app/app/…          signed-in screens; app/track and app/docs are public
lib/               db, auth, http (errors and request ids), shipments, dispatch, routing, eta, gps, sim, notifications
lib/integrations/  sandbox geocoder, notification provider, carrier labels, retry and timeout helpers
lib/ai/            provider boundary, retrieval, guards, assistant, tools, agent
prompts/           versioned assistant prompts
db/                schema.sql, seed.sql
tests/, evals/     vitest suites and the assistant evaluation
```
