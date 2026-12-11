#!/usr/bin/env bash
# Creates the InspectHub database and its two roles (docs/DATA_MODEL.md §2).
# The Postgres image runs this once, as the superuser, when the data volume is first created.
#   inspecthub_owner: runs migrations and seeds; owns the tables; cannot bypass row-level security.
#   inspecthub_app:   used by the API and the worker; owns only the pgboss schema; cannot bypass RLS.
set -euo pipefail

: "${INSPECTHUB_DB:?INSPECTHUB_DB must be set}"
: "${INSPECTHUB_OWNER_PASSWORD:?INSPECTHUB_OWNER_PASSWORD must be set}"
: "${INSPECTHUB_APP_PASSWORD:?INSPECTHUB_APP_PASSWORD must be set}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v db="$INSPECTHUB_DB" \
  -v owner_password="$INSPECTHUB_OWNER_PASSWORD" \
  -v app_password="$INSPECTHUB_APP_PASSWORD" <<'SQL'
CREATE ROLE inspecthub_owner LOGIN PASSWORD :'owner_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE inspecthub_app LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;

CREATE DATABASE :"db" OWNER inspecthub_owner;
\connect :"db"

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO inspecthub_app;

-- pg-boss creates and migrates its own tables, so the app role owns that schema.
-- It holds job ids and payloads ({ tenantId, importId }), never tenant data.
CREATE SCHEMA pgboss AUTHORIZATION inspecthub_app;
SQL
