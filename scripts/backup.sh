#!/bin/sh
# Dumps one database from a running Postgres container.
#   sh scripts/backup.sh <container> <database> <file>
set -eu
[ $# -eq 3 ] || { echo "usage: $0 <container> <database> <file>" >&2; exit 2; }
# The dump holds accounts: readable by its owner only.
umask 077
# Written aside first, so a failed dump never passes for a backup.
docker exec "$1" pg_dump -U "${PGUSER:-postgres}" -Fc "$2" >"$3.part"
mv "$3.part" "$3"
echo "backed up $2 to $3"
