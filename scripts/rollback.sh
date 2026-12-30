#!/bin/sh
# Returns the compose stack to images already built: web first, then server.
# The database is left alone (migrations are additive).
#   sh scripts/rollback.sh <tag>
# COMPOSE_PROJECT_NAME selects the stack. Production: see docs/RUNBOOK.md.
set -eu
[ $# -eq 1 ] || { echo "usage: $0 <tag>" >&2; exit 2; }
cd "$(dirname "$0")/.."
for image in "nocturne-web:$1" "nocturne-server:$1"; do
  docker image inspect "$image" >/dev/null 2>&1 || { echo "no image $image: build it from that sha first" >&2; exit 1; }
done
export WEB_TAG="$1" SERVER_TAG="$1"
docker compose up -d --no-build --no-deps --wait web
docker compose up -d --no-build --no-deps --wait server
echo "now running $1"
