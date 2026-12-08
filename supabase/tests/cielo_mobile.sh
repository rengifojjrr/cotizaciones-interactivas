#!/usr/bin/env bash
# Prueba de las migraciones de Cielo Mobile en un Postgres desechable (nunca contra Supabase).
#   bash supabase/tests/cielo_mobile.sh
# Usa Postgres.app (o PG_BIN=/ruta/bin). Imita lo que importa de Supabase: los roles anon y authenticated, pgcrypto
# en el esquema extensions y los permisos por omisión que dan todo a anon en public (por eso se prueba el revoke).
set -euo pipefail
cd "$(dirname "$0")/../.."
PG_BIN="${PG_BIN:-/Applications/Postgres.app/Contents/Versions/latest/bin}"
DIR="$(mktemp -d)"
PORT="${CIELO_TEST_PORT:-55439}"
trap '"$PG_BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT

"$PG_BIN/initdb" -D "$DIR/data" -U postgres -A trust -E UTF8 --no-locale >/dev/null
"$PG_BIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=''" -l "$DIR/log" -w start >/dev/null
PSQL=("$PG_BIN/psql" -h "$DIR" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)

"${PSQL[@]}" <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
-- Lo mínimo del storage de Supabase para comprobar el bucket.
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create schema extensions;
create extension pgcrypto with schema extensions;
grant usage on schema public, extensions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
-- Algo de otra app, para comprobar que no se toca.
create table public.cq_otra_app (id int);
SQL

for f in supabase/migrations/2026120813*_cielo_mobile*.sql; do
  "${PSQL[@]}" -f "$f"
done
# Aplicarlas dos veces no rompe nada ni duplica.
for f in supabase/migrations/2026120813*_cielo_mobile*.sql; do
  "${PSQL[@]}" -f "$f"
done

"${PSQL[@]}" -f supabase/tests/cielo_mobile_test.sql
echo "cielo_mobile: todo bien"
