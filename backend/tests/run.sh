#!/usr/bin/env bash
# Teste les migrations sur un PostgreSQL local (16+), sans Supabase.
# Usage : PGHOST=/chemin/socket PGUSER=postgres bash backend/tests/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
db=witness_test
psql -q -c "drop database if exists $db" && psql -q -c "create database $db"
run() { psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$1" 2>&1 | grep -v NOTICE || true; }
run "$here/supabase_stubs.sql"
for f in "$here"/../supabase/migrations/00[1-3]_*.sql; do run "$f"; done
psql -q -d "$db" -f "$here/incident_lifecycle_test.sql" 2>&1 | grep -E "ok:|FAILED|ERROR" | sed 's/.*NOTICE:  //'
