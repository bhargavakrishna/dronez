-- Tenant isolation is enforced twice: every key and foreign key starts with tenant_id, and row-level security
-- limits the application role to the tenant set for the transaction. With no tenant set nothing is visible.
-- Never edit a migration that has shipped; add another.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE tenants (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,40}$'),
  name text NOT NULL,
  disabled boolean NOT NULL DEFAULT false,
  ai_assist boolean NOT NULL DEFAULT false,
  sighting_retention_days int NOT NULL DEFAULT 30 CHECK (sighting_retention_days BETWEEN 1 AND 365),
  track_retention_days int NOT NULL DEFAULT 30 CHECK (track_retention_days BETWEEN 1 AND 365)
);
CREATE TABLE command_centers (
  tenant_id text NOT NULL REFERENCES tenants ON DELETE CASCADE,
  id text NOT NULL, name text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE users (
  tenant_id text NOT NULL REFERENCES tenants ON DELETE CASCADE,
  username text NOT NULL, display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('viewer','operator','admin')),
  password_hash text NOT NULL,
  center_id text,
  disabled boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, username),
  FOREIGN KEY (tenant_id, center_id) REFERENCES command_centers (tenant_id, id)
);
CREATE TABLE sites (
  tenant_id text NOT NULL REFERENCES tenants ON DELETE CASCADE,
  id text NOT NULL, name text NOT NULL, description text NOT NULL DEFAULT '',
  mission_kind text NOT NULL, mission_label text NOT NULL,
  lat double precision NOT NULL, lon double precision NOT NULL,
  geofence_m int NOT NULL DEFAULT 2000,
  face_recognition boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE center_sites (
  tenant_id text NOT NULL, center_id text NOT NULL, site_id text NOT NULL,
  PRIMARY KEY (tenant_id, center_id, site_id),
  FOREIGN KEY (tenant_id, center_id) REFERENCES command_centers ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, site_id) REFERENCES sites ON DELETE CASCADE
);
CREATE TABLE drones (
  tenant_id text NOT NULL, id text NOT NULL, site_id text NOT NULL,
  key_hash text UNIQUE,
  epoch int NOT NULL DEFAULT 0,
  last_state jsonb, last_seen timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, site_id) REFERENCES sites ON DELETE CASCADE
);
CREATE TABLE track_points (
  tenant_id text NOT NULL, drone_id text NOT NULL, site_id text NOT NULL, at timestamptz NOT NULL,
  lat double precision NOT NULL, lon double precision NOT NULL, alt real NOT NULL,
  PRIMARY KEY (tenant_id, drone_id, at),
  FOREIGN KEY (tenant_id, drone_id) REFERENCES drones ON DELETE CASCADE
);
CREATE INDEX track_points_at ON track_points (at);
CREATE TABLE watchlists (
  tenant_id text NOT NULL REFERENCES tenants ON DELETE CASCADE,
  id text NOT NULL, name text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE site_watchlists (
  tenant_id text NOT NULL, site_id text NOT NULL, watchlist_id text NOT NULL,
  PRIMARY KEY (tenant_id, site_id, watchlist_id),
  FOREIGN KEY (tenant_id, site_id) REFERENCES sites ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, watchlist_id) REFERENCES watchlists ON DELETE CASCADE
);
CREATE TABLE subjects (
  tenant_id text NOT NULL, id text NOT NULL, watchlist_id text NOT NULL,
  legal_basis text NOT NULL, created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, watchlist_id) REFERENCES watchlists ON DELETE CASCADE
);
CREATE TABLE subject_faces (
  tenant_id text NOT NULL, subject_id text NOT NULL,
  model text NOT NULL, embedding vector(128) NOT NULL, photo bytea NOT NULL,
  PRIMARY KEY (tenant_id, subject_id),
  FOREIGN KEY (tenant_id, subject_id) REFERENCES subjects ON DELETE CASCADE
);
CREATE TABLE sightings (
  tenant_id text NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(),
  site_id text NOT NULL, drone_id text NOT NULL, subject_id text NOT NULL, list text NOT NULL,
  similarity real NOT NULL, samples int NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
  first_seen timestamptz NOT NULL, last_seen timestamptz NOT NULL,
  lat double precision, lon double precision,
  original bytea NOT NULL, enhanced bytea NOT NULL,
  assessment jsonb, reviewed_by text, reviewed_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, site_id) REFERENCES sites ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, subject_id) REFERENCES subjects ON DELETE CASCADE
);
CREATE INDEX sightings_recent ON sightings (tenant_id, site_id, last_seen DESC);
CREATE TABLE control_leases (
  tenant_id text NOT NULL, site_id text NOT NULL,
  username text NOT NULL, holder text NOT NULL, expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, site_id),
  FOREIGN KEY (tenant_id, site_id) REFERENCES sites ON DELETE CASCADE
);
CREATE TABLE audit_log (
  tenant_id text NOT NULL REFERENCES tenants ON DELETE CASCADE,
  id bigint GENERATED ALWAYS AS IDENTITY, at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL, action text NOT NULL, detail jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (tenant_id, id)
);

-- Looked up before the tenant is known, so only the system connection may touch these two.
CREATE TABLE sessions (
  token_hash text PRIMARY KEY, tenant_id text NOT NULL, username text NOT NULL, expires_at timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, username) REFERENCES users ON DELETE CASCADE
);
CREATE TABLE video_tickets (
  ticket_hash text PRIMARY KEY, token_hash text NOT NULL REFERENCES sessions ON DELETE CASCADE,
  site_id text NOT NULL, drone_id text NOT NULL, expires_at timestamptz NOT NULL
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'dronez_app') THEN CREATE ROLE dronez_app NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO dronez_app;

ALTER TABLE command_centers ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON command_centers TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sites TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE center_sites ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON center_sites TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE drones ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON drones TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE track_points ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON track_points TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE watchlists ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON watchlists TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE site_watchlists ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON site_watchlists TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE subjects ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subjects TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE subject_faces ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subject_faces TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE sightings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sightings TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE control_leases ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON control_leases TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_log TO dronez_app
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT ON command_centers, users, sites, center_sites, drones, track_points, watchlists, site_watchlists TO dronez_app;
GRANT UPDATE (last_state, last_seen, epoch) ON drones TO dronez_app;
GRANT INSERT ON track_points TO dronez_app;
GRANT SELECT, INSERT, DELETE ON subjects, subject_faces TO dronez_app;
GRANT SELECT, INSERT, UPDATE ON sightings, control_leases TO dronez_app;
-- Append-only for the application: it cannot rewrite or erase the trail.
GRANT SELECT, INSERT ON audit_log TO dronez_app;
