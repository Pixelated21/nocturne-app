#!/bin/sh
# Exact rows per table, to compare a database with its restored copy.
#   sh scripts/row-counts.sh <container> <database>
set -eu
[ $# -eq 2 ] || { echo "usage: $0 <container> <database>" >&2; exit 2; }
docker exec "$1" psql -U "${PGUSER:-postgres}" -v ON_ERROR_STOP=1 -d "$2" -Atc "
  select schemaname || '.' || tablename,
    (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', schemaname, tablename), false, true, '')))[1]::text
  from pg_tables where schemaname not in ('pg_catalog', 'information_schema')
  order by 1"
