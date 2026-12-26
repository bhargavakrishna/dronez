#!/bin/sh
# Runs once, when the database volume is first created. The app role owns nothing, so
# row-level security always applies to it.
set -eu
psql -v ON_ERROR_STOP=1 -v app_password="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE dronez_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'app_password';
SQL
