-- RouteSphere schema. Re-runnable: drops and recreates everything.
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;

CREATE TABLE depots (
  id text PRIMARY KEY,
  name text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180)
);

CREATE TABLE customers (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL
);

CREATE TABLE drivers (
  id text PRIMARY KEY,
  name text NOT NULL,
  phone text NOT NULL,
  depot_id text NOT NULL REFERENCES depots(id),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE vehicles (
  id text PRIMARY KEY,                       -- e.g. VAN-12
  kind text NOT NULL CHECK (kind IN ('van', 'truck')),
  capacity_kg numeric(10,2) NOT NULL CHECK (capacity_kg > 0),
  depot_id text NOT NULL REFERENCES depots(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'retired')),
  service_due date NOT NULL,
  odometer_km integer NOT NULL DEFAULT 0 CHECK (odometer_km >= 0)
);

CREATE TABLE users (
  id text PRIMARY KEY,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('dispatcher', 'driver', 'warehouse', 'customer', 'admin')),
  driver_id text REFERENCES drivers(id),
  customer_id text REFERENCES customers(id),
  depot_id text REFERENCES depots(id),
  CHECK (role <> 'driver' OR driver_id IS NOT NULL),
  CHECK (role <> 'customer' OR customer_id IS NOT NULL)
);

CREATE TABLE routes (
  id serial PRIMARY KEY,
  vehicle_id text NOT NULL REFERENCES vehicles(id),
  driver_id text NOT NULL REFERENCES drivers(id),
  depot_id text NOT NULL REFERENCES depots(id),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed')),
  planned_km numeric(10,2) NOT NULL DEFAULT 0,
  created_by text NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz
);
-- one open route per vehicle and per driver
CREATE UNIQUE INDEX routes_open_vehicle ON routes(vehicle_id) WHERE status <> 'completed';
CREATE UNIQUE INDEX routes_open_driver ON routes(driver_id) WHERE status <> 'completed';

CREATE TABLE shipment_statuses (code text PRIMARY KEY, terminal boolean NOT NULL DEFAULT false);
INSERT INTO shipment_statuses VALUES
  ('created', false), ('received', false), ('assigned', false), ('picked_up', false),
  ('in_transit', false), ('out_for_delivery', false), ('delivered', true), ('failed', false), ('cancelled', true);

CREATE TABLE status_transitions (
  from_status text REFERENCES shipment_statuses(code),
  to_status text REFERENCES shipment_statuses(code),
  PRIMARY KEY (from_status, to_status)
);
INSERT INTO status_transitions VALUES
  ('created', 'received'), ('created', 'cancelled'),
  ('received', 'assigned'), ('received', 'cancelled'),
  ('assigned', 'picked_up'), ('assigned', 'received'), ('assigned', 'cancelled'),
  ('picked_up', 'in_transit'), ('picked_up', 'received'),
  ('in_transit', 'out_for_delivery'),
  ('out_for_delivery', 'delivered'), ('out_for_delivery', 'failed'), ('out_for_delivery', 'in_transit'),
  ('failed', 'received');

CREATE TABLE shipments (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  tracking_code text NOT NULL UNIQUE,
  customer_id text NOT NULL REFERENCES customers(id),
  depot_id text NOT NULL REFERENCES depots(id),
  recipient text NOT NULL,
  address text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  weight_kg numeric(10,2) NOT NULL CHECK (weight_kg > 0 AND weight_kg <= 5000),
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  notes text,
  status text NOT NULL DEFAULT 'created' REFERENCES shipment_statuses(code),
  route_id integer REFERENCES routes(id),
  stop_seq integer,
  eta timestamptz,
  delayed boolean NOT NULL DEFAULT false,
  delivered_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (window_end > window_start)
);
CREATE INDEX shipments_status ON shipments(status);
CREATE INDEX shipments_route ON shipments(route_id, stop_seq);
CREATE INDEX shipments_customer ON shipments(customer_id);

-- Every status change must follow status_transitions, whoever writes it.
CREATE FUNCTION enforce_shipment_transition() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT EXISTS (SELECT 1 FROM status_transitions WHERE from_status = OLD.status AND to_status = NEW.status) THEN
      RAISE EXCEPTION 'invalid status transition % -> %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER shipments_transition BEFORE UPDATE ON shipments FOR EACH ROW EXECUTE FUNCTION enforce_shipment_transition();

CREATE TABLE shipment_events (
  id bigserial PRIMARY KEY,
  shipment_id integer NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  actor text NOT NULL,
  note text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shipment_events_shipment ON shipment_events(shipment_id, at);

-- Raw GPS history: every event received is kept, including duplicates' first copy and rejected ones.
CREATE TABLE gps_events (
  id bigserial PRIMARY KEY,
  event_id text NOT NULL UNIQUE,
  vehicle_id text NOT NULL REFERENCES vehicles(id),
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  speed_kmh double precision,
  recorded_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (outcome IN ('accepted', 'late', 'rejected')),
  reject_reason text
);
CREATE INDEX gps_events_vehicle_time ON gps_events(vehicle_id, recorded_at DESC);
CREATE INDEX gps_events_received ON gps_events(received_at DESC);

-- Latest trustworthy position per vehicle (projection over gps_events).
CREATE TABLE vehicle_positions (
  vehicle_id text PRIMARY KEY REFERENCES vehicles(id),
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  speed_kmh double precision,
  recorded_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE proofs (
  id serial PRIMARY KEY,
  shipment_id integer NOT NULL UNIQUE REFERENCES shipments(id),
  recipient_name text NOT NULL,
  photo text,
  signature text NOT NULL,
  captured_by text NOT NULL REFERENCES users(id),
  captured_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE maintenance_records (
  id serial PRIMARY KEY,
  vehicle_id text NOT NULL REFERENCES vehicles(id),
  kind text NOT NULL CHECK (kind IN ('service', 'repair', 'inspection', 'tyres')),
  notes text,
  scheduled_for date NOT NULL,
  completed_at timestamptz,
  cost numeric(10,2) CHECK (cost >= 0),
  created_by text NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id serial PRIMARY KEY,
  shipment_id integer REFERENCES shipments(id),
  channel text NOT NULL CHECK (channel IN ('email', 'sms')),
  recipient text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'dead')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  provider_ref text,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX notifications_due ON notifications(status, next_attempt_at);

CREATE TABLE labels (
  id serial PRIMARY KEY,
  shipment_id integer NOT NULL REFERENCES shipments(id),
  idempotency_key text NOT NULL UNIQUE,
  carrier_ref text NOT NULL,
  label_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Runtime switches: integration failure injection, AI kill switch, prompt version pin.
CREATE TABLE settings (key text PRIMARY KEY, value text NOT NULL);
INSERT INTO settings VALUES
  ('notify_mode', 'ok'),         -- ok | flaky | down
  ('geocode_mode', 'ok'),        -- ok | down
  ('ai_enabled', 'true'),
  ('assistant_prompt', 'ops-assistant@v2');

CREATE TABLE ai_requests (
  id serial PRIMARY KEY,
  correlation_id text NOT NULL,
  user_id text NOT NULL REFERENCES users(id),
  kind text NOT NULL,
  prompt_version text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  status text NOT NULL CHECK (status IN ('ok', 'fallback', 'error', 'blocked')),
  latency_ms integer NOT NULL DEFAULT 0,
  tokens_in integer,
  tokens_out integer,
  source_count integer NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_feedback (
  id serial PRIMARY KEY,
  ai_request_id integer NOT NULL REFERENCES ai_requests(id),
  user_id text NOT NULL REFERENCES users(id),
  helpful boolean NOT NULL,
  correction text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agent_runs (
  id serial PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id),
  status text NOT NULL CHECK (status IN ('running', 'awaiting_approval', 'completed', 'rejected', 'failed')),
  state jsonb NOT NULL DEFAULT '{}',
  steps jsonb NOT NULL DEFAULT '[]',
  proposal jsonb,
  decided_by text REFERENCES users(id),
  decided_at timestamptz,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor text NOT NULL,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text NOT NULL,
  detail jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
