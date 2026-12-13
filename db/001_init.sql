-- Jaagte Raho: schema v1. Idempotent: runs again without changes (CREATE ... IF NOT EXISTS only).
-- No audio and no words are ever stored: trips and alerts are counts, times and levels.
-- drivers.id = HMAC-SHA256(DB_ID_SECRET or MEMORY_ID_SECRET, phone), hex. The phone itself is not stored.

CREATE TABLE IF NOT EXISTS drivers (
  id text PRIMARY KEY,
  pin_hash text,
  name text,
  lang text,
  contact_name text,
  role text NOT NULL DEFAULT 'driver',
  sample boolean NOT NULL DEFAULT false,
  fails integer NOT NULL DEFAULT 0,
  lock_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fleets (
  id text PRIMARY KEY,
  name text NOT NULL,
  owner_id text REFERENCES drivers(id) ON DELETE CASCADE,
  sample boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS fleet_drivers (
  fleet_id text NOT NULL REFERENCES fleets(id) ON DELETE CASCADE,
  driver_id text NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  label text,
  PRIMARY KEY (fleet_id, driver_id)
);

CREATE TABLE IF NOT EXISTS trips (
  id text PRIMARY KEY,
  driver_id text NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  checkins integer NOT NULL DEFAULT 0,
  ambers integer NOT NULL DEFAULT 0,
  alarms integer NOT NULL DEFAULT 0,
  stops integer NOT NULL DEFAULT 0,
  sample boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS trips_driver_started ON trips (driver_id, started_at);

CREATE TABLE IF NOT EXISTS alerts (
  id text PRIMARY KEY,
  driver_id text NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  trip_id text,
  at timestamptz NOT NULL,
  level text NOT NULL,
  sms_status text
);
CREATE INDEX IF NOT EXISTS alerts_driver_at ON alerts (driver_id, at);

CREATE TABLE IF NOT EXISTS baselines (
  driver_id text NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  hour_bucket smallint NOT NULL CHECK (hour_bucket BETWEEN 0 AND 23),
  latency_ms_median integer,
  pace real,
  loudness real,
  n integer NOT NULL DEFAULT 0,
  PRIMARY KEY (driver_id, hour_bucket)
);
