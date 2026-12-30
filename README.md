# Nocturne

A tracker for films, series and anime, with watch parties. Mark episodes, rate and review titles, build and share lists, see what friends are watching, and watch together over screen share.

**Live: <https://nocturne.proximity-dev.com>** ("Try the demo" opens a private sample account, no form.)

![Home: the next episode to watch](docs/screenshots/home-desktop.png)

| Library | Title page |
| --- | --- |
| ![Library](docs/screenshots/library-desktop.png) | ![Title page](docs/screenshots/title-desktop.png) |

| Phone, signed out | Phone, title page |
| --- | --- |
| <img src="docs/screenshots/landing-phone.png" width="260" alt="Landing page on a phone"> | <img src="docs/screenshots/title-phone.png" width="260" alt="Title page on a phone"> |

## Features

- One-click demo account, sign-up and onboarding
- Search and browse films, series and anime, with where-to-watch links
- Status and episode progress, ratings, reviews and shareable lists
- Friends, activity feed and notifications
- Import from Letterboxd and from your own AniList data download
- Watch parties: public or private with a code, screen share, chat, optional voice, host controls
- Rate limits on sign-up, sign-in and abuse-prone endpoints

## Architecture

```
browser ── one origin ──┬── /api/*  ── Elysia (Bun) ── PostgreSQL
                        │              └─ TMDB (catalogue), WebSocket parties
                        └── everything else ── TanStack Start (SSR)
peers  ◄──────────── WebRTC, STUN only ────────────►  peers
```

TypeScript throughout: TanStack Start, Router and Query, React, Tailwind, shadcn/ui, Elysia with Eden Treaty (end-to-end types), Drizzle, Better Auth, Vite+. The design notes are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the design system in [docs/DESIGN.md](docs/DESIGN.md).

## Run locally with sample data

Needs Bun 1.4 and Docker. No TMDB key is needed: `CATALOG_MODE=fixtures` (the default in the example file) serves a made-up catalogue.

```bash
bun install
cp apps/server/.env.example apps/server/.env
cp apps/web/.env.example apps/web/.env
```

In `apps/server/.env`, set `DATABASE_URL=postgres://postgres:password@localhost:5432/nocturne`. Then set `BETTER_AUTH_SECRET` and `INTERNAL_PROXY_SECRET` to two values from `openssl rand -base64 32`, and put the same `INTERNAL_PROXY_SECRET` in `apps/web/.env`.

```bash
docker compose up -d --wait postgres
bun run dev
```

If port 5432 is taken, prefix the compose command with `POSTGRES_PORT=55432` and use that port in `DATABASE_URL`.

Open <http://localhost:3001>. The server applies the database migrations when it starts.

## Verify

```bash
docker run -d --name nocturne-test-pg -e POSTGRES_PASSWORD=scratch -p 127.0.0.1:55440:5432 postgres:18.6
bun install --frozen-lockfile
bun run verify
```

`verify` runs lint, type checks for every workspace, unit and integration tests, the production build and the Playwright tests. Ports 3000, 3001, 3101 and 3102 must be free. On Linux, run `bunx playwright install-deps chromium` once.

`bun run test:stack` and `bun run test:e2e:stack` check the Docker images behind a proxy. [docs/RUNBOOK.md](docs/RUNBOOK.md) covers release, rollback, backup and restore.

## Known limitations

- **Watch parties have no relay server (STUN only).** On some networks, such as strict corporate or mobile ones, the shared screen and voice do not connect; chat still works. Members can learn each other's IP address. The join and create screens say so.
- **No email verification or password reset.** There is no email provider.
- **Sign-in lockout is per email address,** so someone who knows your address can lock sign-in for up to 15 minutes. Existing sessions keep working.
- The AniList importer is built from the documented export fields and has not been checked against a real download.
- Not tested on physical phones, Safari, iOS, Firefox, tablets or with screen readers. A watch party was tested between two networks (a home connection and a server), not over mobile data.
- There is one server instance, so each release is a short outage.

## Layout

```
apps/server    Elysia API
apps/web       TanStack Start
packages/ui    shared components and design tokens
packages/db    Drizzle schema, migrations and seed data
packages/auth  Better Auth
packages/env   environment validation
e2e, tests     browser, integration and unit tests
```

## Credits

- Film and series data and images from [TMDB](https://www.themoviedb.org/). This product uses the TMDB API but is not endorsed or certified by TMDB.
- Where-to-watch data from [JustWatch](https://www.justwatch.com/) through TMDB.
- The anime mapping dataset is licensed separately: see [packages/db/seed/anime-map.LICENSE.md](packages/db/seed/anime-map.LICENSE.md).
- Sora typeface, SIL Open Font License.

## Licence

The code is under the [MIT licence](LICENSE). The Nocturne name, mark and brand artwork, third-party data and images, and the datasets and fonts above are not covered by it.
