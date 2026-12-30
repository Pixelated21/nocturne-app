#!/bin/sh
# S21.3: deploy A, add data, deploy B with an additive migration, return to A.
# Everything is local and thrown away: its own compose project, ports, secrets
# and volume. A is HEAD; B is HEAD plus one migration made in a scratch clone.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
work=$(mktemp -d)
sha=$(git rev-parse --short HEAD)
a="rehearsal-a-$sha"
b="rehearsal-b-$sha"
export COMPOSE_PROJECT_NAME=nocturne-rehearsal APP_PORT=3231 POSTGRES_PORT=55443
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
INTERNAL_PROXY_SECRET=$(openssl rand -hex 32)
export BETTER_AUTH_SECRET INTERNAL_PROXY_SECRET
origin="http://localhost:$APP_PORT"
jar="$work/cookies"

cleanup() {
  docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT INT TERM
fail() { echo "FAILED: $1" >&2; exit 1; }
api() { curl -sS --fail-with-body -b "$jar" -c "$jar" -H "origin: $origin" -H "content-type: application/json" "$@"; }
version() { api "$origin/api/ready" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p'; }
query() { docker compose exec -T postgres psql -U postgres -d nocturne -v ON_ERROR_STOP=1 -Atc "$1"; }
make_list() { api -d "{\"name\":\"$1\"}" "$origin/api/lists" >/dev/null; }
has_list() { api "$origin/api/lists" | grep -q "\"$1\"" || fail "list $1 is missing"; }
sign_in() {
  rm -f "$jar"
  api -d '{"email":"rehearsal@example.test","password":"correct-horse-battery"}' "$origin/api/auth/sign-in/email" >/dev/null
}

echo "== deploy A ($a)"
GIT_SHA=$a SERVER_TAG=$a WEB_TAG=$a docker compose build -q server web
SERVER_TAG=$a WEB_TAG=$a docker compose up -d --no-build --wait >/dev/null 2>&1
[ "$(version)" = "$a" ] || fail "A is not serving"
api -d '{"email":"rehearsal@example.test","password":"correct-horse-battery","name":"R"}' "$origin/api/auth/sign-up/email" >/dev/null
make_list before-b
has_list before-b

echo "== build B: A plus one additive migration"
git clone -q "$root" "$work/b"
git -C "$work/b" checkout -q "$sha"
migrations="$work/b/packages/db/src/migrations"
echo 'ALTER TABLE "lists" ADD COLUMN "rehearsal_note" text;' >"$migrations/9999_rehearsal.sql"
bun "$root/scripts/add-journal-entry.ts" "$migrations/meta/_journal.json" 9999_rehearsal
(cd "$work/b" && GIT_SHA=$b SERVER_TAG=$b WEB_TAG=$b docker compose -p nocturne-rehearsal build -q server web)

echo "== back up, then deploy B: server, then web"
postgres=$(docker compose ps -q postgres)
sh scripts/backup.sh "$postgres" nocturne "$work/before-b.dump"
started=$(date +%s)
SERVER_TAG=$b docker compose up -d --no-build --no-deps --wait server >/dev/null 2>&1
WEB_TAG=$b SERVER_TAG=$b docker compose up -d --no-build --no-deps --wait web >/dev/null 2>&1
echo "deploy B took $(($(date +%s) - started)) s"
[ "$(version)" = "$b" ] || fail "B is not serving"
column="select count(*) from information_schema.columns where table_name = 'lists' and column_name = 'rehearsal_note'"
[ "$(query "$column")" = 1 ] || fail "B's migration did not run"
has_list before-b
make_list during-b

echo "== return to A: web, then server"
started=$(date +%s)
sh scripts/rollback.sh "$a" >/dev/null 2>&1
echo "rollback took $(($(date +%s) - started)) s"
[ "$(version)" = "$a" ] || fail "A is not serving after rollback"
[ "$(query "$column")" = 1 ] || fail "the new column was lost"
sign_in
has_list before-b
has_list during-b
make_list after-rollback
has_list after-rollback
curl -sS --fail -o /dev/null -b "$jar" "$origin/lists" || fail "web A does not render"
echo "PASSED: A serves the data written before and during B, on B's schema"
