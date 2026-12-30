# Nocturne runbook

The production design is ARCHITECTURE.md section 12. The steps are rehearsed on a local Docker stack.

## Images

| Image | Dockerfile (context: repository root) | Runs as | Health |
| --- | --- | --- | --- |
| server | `apps/server/Dockerfile` | `bun`, port 3000 | `/api/ready` |
| web | `apps/web/Dockerfile` | `node`, port 3001 | `/health` |

Set the build argument `GIT_SHA` to the commit, or the runtime variable of the same name on the server. `/api/ready` reports it; without it the version reads `dev`.

The server image holds the bundle, the migrations, `purge-tmdb.mjs` and `licenses/anime-map/` (the ODbL notice and the derived database).

## Variables

| Variable | Service | Notes |
| --- | --- | --- |
| `DATABASE_URL` | server | secret |
| `BETTER_AUTH_SECRET` | server | secret, 32 characters or more |
| `INTERNAL_PROXY_SECRET` | server and web, same value | secret, 32 characters or more |
| `PUBLIC_ORIGIN` | server and web | the one origin visitors use |
| `CATALOG_MODE` | server | `live` or `fixtures` |
| `TMDB_API_KEY` | server | secret, live mode |
| `TRUSTED_IP_HEADER` | server and web | the header the proxy sets itself (ARCHITECTURE.md section 9) |
| `INTERNAL_API_URL` | web | the server on the private network |

A missing or invalid variable stops the server at start and names it.

## Local production-like stack

```bash
export BETTER_AUTH_SECRET=$(openssl rand -hex 32) INTERNAL_PROXY_SECRET=$(openssl rand -hex 32)
GIT_SHA=$(git rev-parse --short HEAD) docker compose up -d --build --wait
```

Open <http://localhost:3001>. A Caddy proxy (`deploy/Caddyfile`) stands in for the tunnel's path rule. `docker compose down` keeps the data; `down -v` deletes it.

## One server at a time

Run one replica of the server, with update and rollback order `stop-first` and a 512 MB memory limit. Party presence lives in the server's memory, and a `start-first` order runs the old and new server together. Set both orders in the service's Swarm settings before the first release, then read them back with `docker service inspect <service>`. Each deploy and rollback is a short outage; party clients reconnect after close code 4011.

## Release

1. The gates pass: `bun run verify`, `bun run test:stack`, `bun run test:e2e:stack`, `sh scripts/rollback-rehearsal.sh`.
2. Back up the database, once it holds data.
3. Deploy the server. It applies migrations under an advisory lock before it listens.
4. Check `/api/ready` shows the new sha, then deploy the web app.
5. Smoke test: sign in, open a title, open a party.

Migrations must stay additive (expand, then contract in a later release). Rollback depends on it.

## Rollback

Web first, then server. The database is not touched.

- Hosted: redeploy the previous sha for web, then for server.
- Local stack: `sh scripts/rollback.sh <tag>`, with the two secrets exported as above.

Restore a backup only for damaged data: it loses every later write.

## Backup and restore

```bash
mkdir -p -m 700 "$HOME/nocturne-backups"
sh scripts/backup.sh <postgres-container> nocturne "$HOME/nocturne-backups/nocturne-$(date +%F).dump"
sh scripts/restore.sh <postgres-container> nocturne_restored "$HOME/nocturne-backups/nocturne-<date>.dump"
sh scripts/row-counts.sh <postgres-container> nocturne_restored
```

`restore.sh` only fills an empty database. To recover, restore into a new one, compare the counts, point `DATABASE_URL` at it, restart the server and sign in. Dumps hold accounts: keep them private and outside the repository. Production wants a daily backup kept for 7 days.

## Health and shutdown

`/api/ready` answers 503 while the database is unreachable and recovers without a restart. On SIGTERM the server closes party sockets with code 4011, so clients reconnect, then exits.

## End of the TMDB licence

Stop the server or remove `TMDB_API_KEY`, then run in the server image:

```bash
docker run --rm --network <network> -e DATABASE_URL=... nocturne-server:<tag> bun purge-tmdb.mjs --yes
```
