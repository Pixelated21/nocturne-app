#!/bin/sh
# Restores a dump into an empty database, creating it if needed. It never
# overwrites: a database that already holds tables is refused.
#   sh scripts/restore.sh <container> <database> <file>
set -eu
[ $# -eq 3 ] || { echo "usage: $0 <container> <database> <file>" >&2; exit 2; }
case "$2" in *[!a-z0-9_]* | "") echo "bad database name" >&2; exit 2 ;; esac
[ -s "$3" ] || { echo "no such dump: $3" >&2; exit 2; }
user="${PGUSER:-postgres}"
sql() { docker exec "$1" psql -U "$user" -v ON_ERROR_STOP=1 -d "$2" -Atc "$3"; }
if [ "$(sql "$1" postgres "select count(*) from pg_database where datname = '$2'")" = 0 ]; then
  sql "$1" postgres "create database $2" >/dev/null
fi
tables=$(sql "$1" "$2" "select count(*) from pg_tables where schemaname not in ('pg_catalog', 'information_schema')")
[ "$tables" = 0 ] || { echo "refused: $2 is not empty" >&2; exit 1; }
docker exec -i "$1" pg_restore -U "$user" -d "$2" --no-owner --exit-on-error --single-transaction <"$3"
echo "restored $3 into $2"
