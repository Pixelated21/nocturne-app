# Nocturne architecture

Words used strictly: **must** is a requirement a test checks; **unverified** means nobody has proved it yet.

AniList's [API terms](https://docs.anilist.co/guide/terms-of-use) do not allow tracker services to use it, so anime comes from TMDB and AniList users import their own data download. The AniList API is never called.

## 1. System shape

```
browser ── https://nocturne.proximity-dev.com (one origin)
   │            cloudflared (Cloudflare Tunnel, no public container ports)
   ├─ /api/*  ─────────────► nocturne-server :3000  Elysia on Bun (REST, Better Auth, WebSocket, jobs)
   └─ /*      ─────────────► nocturne-web    :3001  TanStack Start SSR
                                   │ INTERNAL_API_URL (private network, SSR reads)
                                   ▼
nocturne-server ── DATABASE_URL ─► nocturne-postgres (Postgres 18, no public port)
nocturne-server ─────────────────► api.themoviedb.org
browser ◄── WebRTC peer to peer ──► browser   (STUN; TURN only if §10.3 passes)
browser ─────────────────────────► image.tmdb.org (posters)
```

- **One origin.** No CORS, no cross-site cookies. Local development matches it: Vite on 3001 proxies `/api` (including WebSocket upgrades) to 3000.
- **One server replica.** Party presence and signalling live in process memory. A second replica needs a shared bus and is out of scope. Do not scale the service above 1.
- **Stack:** TypeScript with the existing Vite+ (`vp`) workspace runner. No Redis, queue product or object storage.

### Repository layout

```
apps/server/src/
  index.ts            listen + job loop only
  app.ts              builds the Elysia app; exports type App; importable by tests
  http/               errors.ts, auth-guard.ts, client-ip.ts, rate-limit.ts, security-headers.ts
  modules/<name>/     routes.ts (HTTP + validation) · service.ts (rules) · repo.ts (SQL) · *.test.ts
                      names: auth, profile, catalog, tracking, reviews, lists, friends, activity,
                             notifications, imports, demo, parties, account
  realtime/           party-hub.ts, protocol.ts, ice.ts
  jobs/               runner.ts plus one file per job
apps/web/src/
  routes/             thin route files: loader, search validation, component import
  features/<name>/    components, queries.ts (queryOptions + mutationOptions factories)
  lib/                api.ts (Eden client), errors.ts, auth-client.ts
packages/ui           design tokens and shared components (the living design system)
packages/db           schema/, migrations/ (committed), migrate.ts, seed/
packages/auth, env, config
e2e/                  Playwright specs, fixtures, fake TMDB server
```

Routes never contain SQL; services take `(db, actor, input)` so rules are testable without HTTP.

## 2. Roles

| Role | How it is known | Notes |
| --- | --- | --- |
| Visitor | no session | Reads catalogue, real users' public reviews, shared lists |
| User | session, `user_profile.kind = 'user'` | |
| Demo | session, `kind = 'demo'` | A private sandbox per visitor, deleted after 24 h (§8) |
| Cast | `kind = 'cast'` | Seeded fictional friends in the demo. No credentials, so sign-in is impossible |
| Party host / guest | `party_members.role` | Scoped to one party |

There is no admin role or admin UI. Operator actions are scripts run in the server container.

**Realm rule (used everywhere):** `realm(user) = kind === 'user' ? 'real' : 'demo'`. Any operation that connects two people (search, friend request, invite, join, notification, feed, review list) **must** filter on equal realm in SQL. Cross-realm targets return 404, not 403.

## 3. Features and routes

| Screen / route | Who | Purpose and required states |
| --- | --- | --- |
| `/` | all | Landing. "Try the demo" (primary), "Sign up", real posters |
| `/login`, `/signup` | visitor | Forms; wrong password; 429 with countdown; no-email-recovery notice on sign-up |
| `/onboarding` | user | Handle, types, genres, region. Skippable; re-editable from settings |
| `/discover` | all | Hero, continue watching (signed in), trending rails |
| `/movies` `/series` `/anime` | all | Browse with genre, year, sort, paging held in the URL |
| `/search?q=&type=&page=` | all | Debounced; idle, loading, none found, upstream down |
| `/title/$type/$tmdbId` | all | `type` is `movie` or `tv`. Detail, providers, status, rating, reviews, add to list, seasons |
| `/title/tv/$tmdbId/season/$n` | all | Episodes, mark one, mark up to here, mark season |
| `/library?status=&type=&sort=` | user, demo | Tracked titles with counts; empty state per tab |
| `/lists`, `/lists/$id` | owner | Create, rename, reorder, delete, share on/off |
| `/l/$token` | all | Shared list, read only, `noindex` |
| `/friends`, `/friends/requests` | user, demo | Search by handle, requests in and out, unfriend, block |
| `/u/$handle` | same realm | Public card; library summary only for friends |
| `/activity?scope=friends\|me` | user, demo | Feed and own diary |
| `/notifications` | user, demo | List, mark one or all read, unread badge |
| `/settings` | user (demo: read only) | Tastes, privacy, password, sessions, delete account |
| `/settings/import`, `/settings/import/$jobId` | user, demo (sample file only) | Upload, progress, review matches, apply, summary |
| `/parties`, `/parties/new`, `/parties/join` | user, demo | Public parties, create, enter code |
| `/party/$id` | members | Lobby, live, reconnecting, host away, removed, ended, full, relay missing |
| `/credits`, `/privacy` | all | TMDB, JustWatch, dataset notices; what is stored, peer IP exposure |
| 404 and error pages | all | Branded, with a way back |

Desktop navigation: Discover, Movies, Anime, Series, Library, Parties, Search, Notifications, user menu. Mobile bottom bar: Discover, Search, Library, Parties, Profile. There is no player.

**Route nesting rule:** a route with children must be a layout that renders `<Outlet/>` with its page in `index.tsx`.

## 4. Data model

Postgres 18, Drizzle, `timestamptz` everywhere, UUIDv7 text ids unless stated. All user foreign keys are `ON DELETE CASCADE` unless noted. Better Auth owns `user`, `session`, `account`, `verification`.

| Table | Columns that matter | Constraints and indexes |
| --- | --- | --- |
| `user_profile` | user_id PK, kind `user\|demo\|cast`, handle, onboarded_at, preferred_types[], preferred_genres int[], region (default `US`), activity_visibility `friends\|private`, demo_expires_at | unique(lower(handle)); check handle `^[a-z0-9_]{3,20}$`; index(demo_expires_at) where kind='demo' |
| `titles` | id, source `tmdb\|fixture`, media_type `movie\|tv`, external_id, is_anime, name, original_name, overview, poster_path, backdrop_path, release_date, runtime_min, genres int[], season_count, episode_count, upstream_status, refreshed_at, purged_at | **unique(source, media_type, external_id)**; index(refreshed_at) |
| `seasons` | title_id, number, name, episode_count, air_date, refreshed_at | PK(title_id, number) |
| `episodes` | title_id, season_number, number, name, air_date, runtime_min | PK(title_id, season_number, number) |
| `title_providers` | title_id, region, offer `stream\|rent\|buy`, provider_id, name, logo_path, tmdb_link, fetched_at | PK(title_id, region, offer, provider_id) |
| `provider_fetches` | title_id, region, fetched_at | PK(title_id, region); records "none available" as a real answer |
| `user_titles` | user_id, title_id, status `want\|watching\|completed\|on_hold\|dropped`, rating smallint null, notes, started_on, completed_on, created_at, updated_at | PK(user_id, title_id); check rating 1..10; index(user_id, status, updated_at desc) |
| `episode_watches` | user_id, title_id, season_number, episode_number, watched_at | PK of the first four. No FK to `episodes`, so a catalogue refresh can never erase progress. FK (user_id, title_id) to `user_titles`, cascade |
| `reviews` | id, user_id, title_id, body, contains_spoilers, created_at, updated_at | unique(user_id, title_id); check length 1..5000; index(title_id, created_at desc) |
| `lists` | id, user_id, name, description, share_token null, created_at, updated_at | unique(share_token); name 1..80 |
| `list_items` | list_id, title_id, position int, note, added_at | PK(list_id, title_id); index(list_id, position) |
| `friendships` | user_a, user_b, requested_by, status `pending\|accepted\|declined`, created_at, accepted_at, declined_at (a declined row stays 30 days' wait; a block does not remove it) | **PK(user_a, user_b), check user_a < user_b**, check requested_by in (a, b); index(user_b) |
| `blocks` | blocker_id, blocked_id | PK(both) |
| `activity_events` | id, user_id, type `tracked\|review\|list`, title_id null (set null), list_id null (cascade), data jsonb (never notes or review text), created_at | index(user_id, created_at desc, id). Written in the change's transaction; `tracked` events for one title collapse within 10 minutes of the first; removing the tracked title or review removes its events; visibility, friendship, block and realm are checked on read |
| `notifications` | id, user_id, type, actor_id null, party_id null, dedupe_key, read_at, created_at | unique(user_id, dedupe_key); index(user_id, created_at desc). `dedupe_key` is type and actor; a request withdrawn, declined or blocked takes its notification with it |
| `import_jobs` | id, user_id, source `letterboxd\|anilist`, status (§5.4), counts jsonb, error_code, locked_until, attempts, created_at, finished_at | partial unique(user_id) where status is active, so one job at a time |
| `import_items` | job_id, row_no, raw jsonb, match_state `pending\|matched\|ambiguous\|unmatched\|skipped`, candidates jsonb, title_id null, applied_at | PK(job_id, row_no) |
| `parties` | id, host_id, title_id null, name, visibility `public\|private`, join_code, locked, max_size, state `lobby\|live\|ended`, realm, created_at, ended_at, end_reason | unique(join_code) where state <> 'ended'; check max_size 2..6; index(realm, visibility, state) |
| `party_members` | party_id, user_id, role `host\|guest`, joined_at, left_at | PK(party_id, user_id); partial unique(party_id) where role='host' |
| `party_bans` | party_id, user_id | PK |
| `party_messages` | id, party_id, user_id null (set null), kind `user\|system`, body, client_id, created_at | unique(party_id, user_id, client_id); check length 1..500; index(party_id, created_at) |
| `rate_limits` | key PK, window_start, count | swept hourly |

Rules:

- **Rating lives only in `user_titles.rating`.** The review shows the author's current rating through a join. Storing it once means the two cannot disagree.
- **Progress** is the count of `episode_watches`; "next episode" is computed. Specials (season 0) never count toward completion.
- **Status transitions** are one service function, `applyTracking`: first watched episode moves `want` to `watching` and sets `started_on`; watching the last aired episode of an ended show offers completion and never forces it; marking completed fills aired episodes; removing a title deletes its watches after confirmation. Rating a title that is not in the library records it as `completed` (film) or `watching` (series), never `want`; the feed reads "rated".
- **Migrations:** `drizzle-kit generate`, committed SQL, never `push`. Expand and contract: a release may add, and may only drop what the previous release no longer reads. This is what makes image rollback safe.
- **Deleting an account** cascades. Party messages keep the text with a null author, shown as "Deleted user", until the party's own cleanup.
- **Retention jobs** (Postgres advisory lock, every 10 min): expired demo sandboxes; ended parties and their messages after 7 days; import raw rows 7 days after finish; read notifications after 90 days; TMDB rows per §6.3.

## 5. HTTP API

Conventions: JSON; prefix `/api`; TypeBox schema on every body, query and params (`additionalProperties: false`); the web client uses Eden Treaty with `parseDate: false`. Success returns the resource. Errors always use:

```json
{ "error": { "code": "PARTY_FULL", "message": "This party is full.", "fields": { "name": "..." }, "retryAfter": 30 } }
```

Codes: `VALIDATION` 422, `UNAUTHENTICATED` 401, `FORBIDDEN` 403, `DEMO_RESTRICTED` 403, `NOT_FOUND` 404, `CONFLICT` 409 (plus specific ones such as `PARTY_FULL`, `PARTY_LOCKED`), `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429 with `Retry-After`, `CATALOG_UNAVAILABLE` 503, `INTERNAL` 500. A 500 body never contains SQL or a stack trace; it carries a `requestId` that is also in the log. Lists use an opaque cursor: `?cursor=&limit=` (default 24, max 50) returning `{ items, nextCursor }`.

### 5.1 Endpoints

Access: **P** public, **S** any session, **U** real user only (demo gets `DEMO_RESTRICTED`), **O** owner of the resource.

| Method and path | Access | Notes |
| --- | --- | --- |
| `GET /api/health`, `GET /api/ready` | P | Ready runs `select 1` and reports `{ ok, version, catalog: "live"\|"fixtures"\|"down" }`; no secrets |
| `* /api/auth/*` | P | Better Auth. `disabledPaths`: `/update-user`, `/change-email`, `/delete-user`, `/request-password-reset`, `/reset-password`, `/send-verification-email`, `/list-sessions`, `/revoke-session`, `/revoke-sessions`, `/revoke-other-sessions`, `/update-session` (Better Auth's list returns session tokens; `/api/me/sessions` replaces it) |
| `POST /api/demo` | P | Creates a sandbox and session (§8) |
| `GET /api/me` | S | User, profile, kind, unread count |
| `PATCH /api/me/profile` | S | Handle change is U only |
| `GET /api/me/handle-available?h=` | S | |
| `DELETE /api/me` | U | `{ password }`; ends hosted parties and removes the account's limiter counts |
| `GET /api/me/sessions` | U | `id`, `userAgent`, `createdAt`, `current`; never a token |
| `DELETE /api/me/sessions`, `DELETE /api/me/sessions/:id` | U | Every session but this one; or one other session (404 if not the caller's, 409 for this one) |
| `GET /api/catalog/trending?type=` | P | `movie`, `tv`, `anime` |
| `GET /api/catalog/browse?type=&genre=&year=&sort=&page=` | P | |
| `GET /api/catalog/search?q=&type=&page=` | P | q 2..100 characters; does not write to the database |
| `GET /api/catalog/titles/:type/:tmdbId` | P | Upserts and refreshes the title |
| `GET /api/catalog/titles/:type/:tmdbId/providers?region=` | P | |
| `GET /api/catalog/titles/tv/:tmdbId/seasons/:n` | P | |
| `GET /api/library?status=&type=&sort=&cursor=`, `GET /api/library/counts?type=` | S | `type`: `movie`, `tv`, `anime` (anime is in neither of the others). `sort`: `updated`, `name`, `rating`, `released` |
| `GET /api/library/continue` | S | Up to three series in progress with their next aired episode |
| `GET /api/tracking/:titleId` | S | Status, rating, watched episodes |
| `PUT /api/tracking/:titleId` | S | `{ status?, rating?, notes?, ifNew? }`; upsert; idempotent. `ifNew` (the "Want to watch" button) leaves a title already in the library unchanged |
| `DELETE /api/tracking/:titleId` | S | |
| `PUT /api/tracking/:titleId/episodes` | S | `{ season, episodes: number[], watched: boolean }` or `{ upTo: { season, episode } }` |
| `GET /api/titles/:titleId/reviews?cursor=` | P | Realm filtered, newest first. `mine` carries the caller's own review, which `items` never repeats |
| `PUT`, `DELETE /api/titles/:titleId/review` | S | Own review |
| `GET`, `POST /api/lists`; `GET`, `PATCH`, `DELETE /api/lists/:id` | O | |
| `PUT`, `DELETE /api/lists/:id/items/:titleId`; `PUT /api/lists/:id/order` | O | Order sends the full id array; mismatch is 409. Not paged: at most 100 lists per person and 200 titles per list (409 past either), so the order is always complete. `GET /api/lists?titleId=` marks the lists holding that title |
| `POST`, `DELETE /api/lists/:id/share` | O | Creates or revokes the token |
| `GET /api/shared-lists/:token` | P | Demo-owned tokens resolve only for that demo session |
| `GET /api/people/search?q=` | S | Handle prefix, 3+ characters, max 10; never returns email |
| `GET /api/people/:handle` | S | |
| `GET /api/friends`, `GET /api/friends/requests` | S | `/friends` also lists the people the caller has blocked |
| `POST /api/friends/requests` | S | `{ handle }`. If the other person already asked, this accepts |
| `POST /api/friends/requests/:userId/accept`, `DELETE /api/friends/requests/:userId` | S | Only the recipient accepts; either side can withdraw or decline |
| `DELETE /api/friends/:userId`; `PUT`, `DELETE /api/blocks/:userId` | S | Block removes the friendship silently |
| `GET /api/activity?scope=friends\|me&cursor=&limit=` | S | |
| `GET /api/notifications?cursor=&limit=`, `POST /api/notifications/read` | S | `{ ids }` (at most 50, all the caller's own, else 404) or `{ all: true }`; returns `{ unread }` |
| `POST /api/imports` | S | Multipart `source`, `file`; demo sends `{ sample: true }` instead |
| `GET /api/imports` | S | `{ job }`: the caller's newest import, or null |
| `GET /api/imports/:id`, `GET /api/imports/:id/items?state=&cursor=` | O | |
| `PATCH /api/imports/:id/items/:rowNo` | O | `{ titleId }` (a candidate), `{ tmdbId }` (a film found by hand) or `{ skip: true }`; only while in review |
| `POST /api/imports/:id/apply`, `POST /api/imports/:id/cancel` | O | `{ onConflict: "keep"\|"replace" }`; idempotent |
| `GET /api/parties` | S | Public, not ended, same realm |
| `POST /api/parties` | S | One active hosted party per user |
| `POST /api/parties/join` | S | `{ code }` for private or `{ partyId }` for public **only**, or for a private party the caller was invited to (the invitation notification, while still friends) |
| `GET /api/parties/:id` | member | Last 50 messages in order. `joinCode` only to the host. A non-member gets a public card for a public party, otherwise 404 |
| `PATCH /api/parties/:id` | host | name, visibility, locked, max_size |
| `POST /api/parties/:id/{start,end,rotate-code,leave}` | host; leave: member | |
| `POST /api/parties/:id/members/:userId/remove` | host | Removes, bans, closes the socket |
| `POST /api/parties/:id/invites` | host | Friends only |
| `POST /api/parties/:id/members/:userId/mute` | host | `{ muted }`; kept on the membership, so a reload or rejoin does not undo it |
| `POST /api/parties/:id/ice` | member | ICE servers (§10) |

### 5.2 Party WebSocket: `GET /api/parties/:id/ws`

**Before upgrade** the server must check, in order: `Origin` equals the public origin (else 403), valid session (401), current membership and not banned (404), party not ended (410). Browsers hide upgrade statuses, so the client calls `GET /api/parties/:id` first to learn why.

Per-socket state **must** be stored in `ws.data` or keyed by a stable `ws.id`. Never key by the `ws` object: Elysia passes a new wrapper to each event.

Every message is `{ v: 1, t: string, ... }`, at most 32 KB, validated on both sides from the shared `protocol.ts`.

| Client to server | Fields | Rule |
| --- | --- | --- |
| `chat` | clientId, body | Trim, 1..500; stored; duplicate clientId is acknowledged, not stored twice |
| `signal` | to, sessionId, description or candidate | Delivered to one connected member only |
| `share` | on, streamId | Host only |
| `voice` | on | Presence flag |
| `ping` | | Every 25 s, under the proxy idle limit |

| Server to client | Fields |
| --- | --- |
| `welcome` | self, sessionId, members with presence, sharing, state, last message id |
| `presence` | userId, sessionId, online, voice |
| `chat` | message (server id, clientId, author, body, createdAt) |
| `signal` | from, fromSessionId, description or candidate. `from` is always set by the server |
| `share` | userId, on, streamId |
| `party` | none: a notice to fetch the party again, so the join code never travels to guests |
| `muted` | userId, muted. Peers stop playing that member's audio |
| `error` | code, retryAfter |

Built: `chat` and `ping`. Built: `signal` (its own 200 per 10 s allowance, delivered only to the named session) and `share` (a `FORBIDDEN` error from a guest); `welcome.members` carry the `sessionId` of those connected. Built: `voice`, `muted`, and `voice`/`muted` on `welcome.members` and `presence`. A mute is enforced by every listener not playing that member, since audio never passes through the server. `realtime/ice.ts` answers STUN only; the relay brakes are tested against a fake and **no relay client exists yet**, so the server refuses to start with `TURN_ENABLED=true` (still to be written). The host's share ends with the host's socket; after a reload the host presses Share screen again, because a browser only captures on a click. A member who leaves is closed with 1000. The session and membership check runs every 45 s, and at once after sign-out or a password change.

Close codes: 4000 replaced by a newer tab, 4001 session ended, 4003 removed, 4008 flooding, 4010 party ended, 4011 server restarting. The client reconnects with jittered backoff (1 s up to 30 s) for 1001, 1006 and 4011 only, and refetches the party to fill gaps.

Server duties: one socket per user per party (newest wins); recheck session and membership every 60 s; signing out, removal, a ban and party end close sockets at once; drop a socket silent for 60 s; close a client with more than 1 MB buffered.

### 5.3 Party lifecycle

`lobby → live → ended`. The first share moves the party to live. Host disconnected: guests see "Host away"; after 5 minutes the party ends with `host_left`. No host transfer in v1. The server ends parties older than 12 h. On boot, parties keep their state and the 5-minute host timer restarts. Joining uses one transaction with `SELECT ... FOR UPDATE` on the party row and counts members with `left_at IS NULL`.

### 5.4 Import lifecycle

`uploaded → matching → review → applying → done`, or `failed` / `cancelled`. The in-process worker claims jobs with `FOR UPDATE SKIP LOCKED` and a renewable `locked_until`, so a restart resumes at the first pending row. `apply` runs in batches of 100, each in its own transaction, and marks `applied_at`; running it again changes nothing.

## 6. Catalogue: TMDB and anime

### 6.1 Terms that become requirements

| Source | Requirement | How it is met |
| --- | --- | --- |
| [TMDB terms](https://www.themoviedb.org/api-terms-of-use) §1C | Nothing cached longer than 6 months | §6.3, hard limit 170 days |
| §2 | Non-commercial only | No ads, payments or affiliate links. Residual risk: the terms' examples of commercial use are broad; Nocturne earns nothing |
| §3 | TMDB logo, less prominent than ours, plus the notice | Footer link and `/credits`, verbatim: "This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB." |
| §1D | Purge everything if the licence ends | `scripts/purge-tmdb.ts` |
| §1C | Not for ML or AI use | No recommender trained on or prompted with TMDB data |
| [Watch providers](https://developer.themoviedb.org/reference/movie-watch-providers) | Credit JustWatch or lose access | "Streaming data by JustWatch" beside every provider row. Links go to the TMDB watch page; TMDB supplies no deep links |
| [Rate limit](https://developer.themoviedb.org/docs/rate-limiting) | About 40 requests/s, respect 429 | Client-side cap of 20/s and 10 concurrent; honour `Retry-After` |
| [AniList terms](https://docs.anilist.co/guide/terms-of-use) | Trackers may not use the API | No API calls |
| [Fribb/anime-lists](https://github.com/Fribb/anime-lists) (ODbL 1.0) | Attribution, share-alike on the derived database | `packages/db/seed/anime-map.json` carries its licence and notice; credited on `/credits` |

### 6.2 Anime without AniList

`is_anime` is true when TMDB genre 16 (Animation) is present **and** `original_language` is `ja`. `/anime` merges TMDB discover for tv and movie with those filters. Anime is a category, not a media type, so an anime film keeps film behaviour.

### 6.3 Client, cache and refresh

- Key as a `Bearer` header, never in a URL (URLs reach logs). If the supplied value is a v3 key rather than a read token, the client uses `api_key` and the logger redacts it.
- 5 s timeout, one retry on network error or 5xx, identical in-flight requests shared.
- In memory (LRU, 500 entries): trending 1 h, browse 1 h, search 10 min.
- In Postgres: title 24 h, season 24 h, providers 24 h. A stale row is served at once and refreshed in the background.
- Daily job: rows at 150+ days are refreshed if any user references them, otherwise deleted. If refresh keeps failing until day 170, content columns are cleared and `purged_at` is set. The user's tracking survives and the title shows as "Details unavailable".
- Always request by media type. TMDB movie 1396 and tv 1396 are different works.
- `include_adult=false`; results flagged adult are dropped.
- Images load from `image.tmdb.org` with width-appropriate sizes and a branded fallback.

### 6.4 Missing key and upstream failure

`CATALOG_MODE` is `live` or `fixtures`.

| Situation | Behaviour |
| --- | --- |
| `fixtures` | About 60 hand-written titles, `source = 'fixture'`, original placeholder posters, a persistent "Sample catalogue" label |
| `live`, no key | Server starts; catalogue endpoints return `CATALOG_UNAVAILABLE`; `/ready` reports `down`. It never silently switches to fixtures |
| `live`, upstream failing | Serve stored rows if present, otherwise 503 with a retry screen |
| `live`, nothing found | An empty result. Fixtures are never mixed in |

Changing production from fixtures to live removes fixture rows through a script; real users' tracking of fixtures is listed first.

## 7. Authentication and authorisation

- Better Auth 1.7.x, email and password (minimum 10 characters, maximum 128), database sessions: 30 days, refreshed daily. Cookie: `__Secure-` prefix, `HttpOnly`, `Secure`, `SameSite=Lax`, host-only.
- Password change revokes other sessions. Sign-up creates the profile in the same flow; a missing profile is repaired on the next request.
- CSRF: `SameSite=Lax`, plus an `Origin` check on every non-GET request and on WebSocket upgrades.
- SSR: the web server forwards only the `cookie` header to `INTERNAL_API_URL`, plus the resolved client address signed with `INTERNAL_PROXY_SECRET`. One `QueryClient` **per request**. HTML for signed-in pages is `Cache-Control: private, no-store`.

| Capability | Visitor | User | Demo | Notes |
| --- | --- | --- | --- | --- |
| Browse, search, title pages | yes | yes | yes | |
| See reviews | real only | real only | cast and own | |
| Track, rate, own lists | no | yes | yes, own sandbox | |
| Write a review | no | yes, public | yes, seen only by itself | |
| Share a list | no | yes, public link | link opens only in its own session | |
| Friends, feed, notifications | no | real realm | cast only | |
| Import | no | upload | bundled sample | |
| Create or join a party | no | real realm | demo realm | |
| Change password, handle, delete account | no | yes | **no** | UI explains why |
| Party: chat, voice, watch | no | member | member | Rechecked on the server |
| Party: share, remove, mute, lock, code, end | no | host | host | |
| Read another person's library summary | no | accepted friend and not private | cast only | |

Ownership failures return 404. **A route-inventory test must fail when any route lacks a declared access level**, so a new endpoint cannot ship unguarded.

## 8. Demo account

One click (`POST /api/demo`) creates a **private sandbox**: a new `demo` user, a session, and a copy of the seeded template (about 40 tracked titles across statuses, episode progress, ratings, 3 lists, 4 cast friends with activity, one incoming friend request, unread notifications). A shared demo login was rejected: visitors would overwrite each other, and one could leave abuse for the next recruiter to find.

- Cast respond by rule: they accept requests at once. They never chat.
- The template has fixture and TMDB variants, so the demo works in both catalogue modes.
- Sandboxes expire after 24 h; the cleanup job deletes them. A cap of 500 live sandboxes returns a friendly "demo is busy" with the public catalogue as the alternative.
- Clicking again with a live demo session reuses it. A signed-in real user is asked before being switched.
- "Keep this library" conversion is not in v1.
- Two demo visitors may meet in a private party by sharing a code. That stays inside the demo realm.

## 9. Rate limits

One Postgres-backed fixed-window limiter with an atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`. Better Auth uses the same function through `rateLimit.customStorage.consume`. WebSocket limits are in memory. IPv6 is keyed by /64.

| Action | Limit | Key |
| --- | --- | --- |
| Sign-up | 10 per hour, 20 per day | IP |
| Sign-in | 10 per 5 min; and 10 failures per 15 min | IP; email hash |
| Create demo | 5 per hour; 60 per hour overall | IP; global |
| Password change or check, account delete (one shared count) | 5 per hour | user |
| Search and browse | 60 per min; 120 per min | IP; user |
| Title, season, provider pages | 120 per min | IP |
| People search | 30 per min | user |
| Friend requests | 20 per day, 50 pending | user |
| Publishing: review writes; list create, rename, share | 30 per hour | user |
| Arranging lists: add, remove, reorder, delete, stop sharing | 120 per min | user |
| Tracking writes | 120 per min | user |
| Import upload | 5 per day, one active | user |
| Import picks by hand | 120 per min | user |
| Create party | 10 per day, one active | user |
| Join by code | 10 per 10 min; 30 per hour | user; IP |
| Party invites | 20 per hour, one per friend per party | user |
| ICE credentials | 6 per hour per party | user |
| Chat | 5 per 5 s | socket |
| Signals | 200 per 10 s | socket |
| WebSocket connects | 20 per min | user |

**Client address.** The limiter is only as good as this. With the tunnel in §11, `CF-Connecting-IP` is set by Cloudflare and the containers have no public port, so `TRUSTED_IP_HEADER=cf-connecting-ip` is safe. If traffic instead passes through Traefik on the public IP, anyone can forge that header, so the value must be `x-real-ip` as set by Traefik. The server resolves the address once, deletes all incoming forwarding headers, and hands Better Auth its own `x-nocturne-ip`. In production a missing address fails `/ready` for that request, except over loopback (the container's own health check). Limits must be proved live from two addresses, including a forged header.

## 10. Party media and relay

### 10.1 Topology

Peer to peer mesh, one `RTCPeerConnection` per pair, using the perfect negotiation pattern (the lower user id is polite). Maximum 6 people. Screen: up to 1280×720 at 30 fps, 1.5 Mbps per guest, so a host needs about 7.5 Mbps upload for five guests. Voice: Opus, 32 kbps, off by default, microphone requested only on the user's click.

- Phones cannot share a screen (`getDisplayMedia` is missing). Detect it, hide the control and say so. Phones can watch, chat and talk.
- Audio capture varies by browser and platform; show "no audio is being shared" when the stream has no audio track.
- Protected video captures as black. Sample frames on the host; if they stay black for 5 s, show a hint.
- Browser autoplay may block sound: show "Tap for sound".
- A failed connection gets one ICE restart, then a plain message that this network needs a relay.

### 10.2 Options

| Option | Cost | Verdict |
| --- | --- | --- |
| STUN only (`stun.cloudflare.com:3478`, free) | $0 | **Default.** Some network pairs will fail; the UI states it before joining |
| Cloudflare TURN | $0 up to 1,000 GB per month, then metered | Only after §10.3 |
| Self-hosted coturn | No fee, but opens UDP ports and uses shared server bandwidth | Not used |
| SFU | Same free pool, much more work | Out |

Worst case with every guest relayed: 1.5 Mbps is about 0.7 GB per guest-hour, so a full party is about 3.5 GB per hour.

### 10.3 $0 verification (all must pass; otherwise stay STUN-only and say so)

1. In the Cloudflare dashboard, open Realtime → TURN and create a key **only if** no payment method, plan change or billing confirmation is requested. If any appears, stop. This is the "no billing change" test.
2. Record the published price page and date. Read the account's current Realtime usage; other projects share the 1,000 GB.
3. Create an API token limited to Account Analytics read. Query `callsTurnUsageAdaptiveGroups` for the month and confirm it answers.
4. Prove the brakes on a test key:
   - credentials issued only to current members of a live party, TTL 1 h, at most 20 valid at once;
   - a job polls usage every 5 minutes; at **500 GB in the month** it stops issuing and revokes live credentials;
   - two failed polls in a row do the same.
5. Force `iceTransportPolicy: "relay"` between two browsers, confirm a relay candidate and decoded frames, then confirm the usage appears in analytics.
6. Record the evidence, then set `TURN_ENABLED=true`.

Why 500 GB: a member could misuse a credential at Cloudflare's documented 50 to 100 Mbps ceiling. Twenty credentials at 100 Mbps for one 5-minute poll is about 75 GB, so the overshoot stays far below 1,000 GB unless another project uses the remainder; the poll therefore reads the whole account, not one key.

### 10.4 Two-network proof

One browser hosts from a home connection and a second, on a server in another network, joins the live party. Pass: chat both ways, `framesDecoded` rising for 30 s, voice packets received, and the selected candidate types recorded. Without a relay, a failure is reported as the known limitation.

## 11. Threat notes

| Area | Threat | Control |
| --- | --- | --- |
| Party | Outsider opens the socket of a private party | Checks before upgrade (§5.2) |
| Party | Another website opens a socket using the user's cookies | `Origin` allowlist, `SameSite=Lax` |
| Party | Guessing codes | 8 characters from a 32-character set by CSPRNG (about 10¹² values), join limits, rotate, lock, same 404 for wrong and ended |
| Party | Removed guest stays connected | Remove also bans, closes the socket and tells peers to drop the connection |
| Party | Forged sender or hijacked signalling | Server sets `from`; delivery only to the named member |
| Party | **Peers learn each other's IP address** | Stated before joining. With TURN, public parties force relay. Without it, public join needs explicit confirmation |
| Party | Host shares offensive content | Leave and block; public list hides blocked hosts. No recording or moderation: a stated limitation |
| Party | Chat or signal flooding | Limits, 32 KB cap, close 4008 |
| Friends | Harvesting accounts or emails | Handle search only, no email in any response, limits |
| Friends | Harassment by repeat requests | Declined pair waits 30 days; block is silent; pending cap |
| Friends | Feed leaks | Filter in SQL by accepted friendship, visibility, block and realm; tests for each |
| Import | Zip bomb, path traversal | §11.1 |
| Import | Stored script in review text | Converted to plain text; React escaping; no `dangerouslySetInnerHTML` |
| Import | Formula injection | No CSV export exists. If one is added, neutralise `= + - @` |
| Demo | Mass creation, resource use | Limits, cap, expiry |
| Demo | Used to reach or impersonate real people | Realm rule |
| Lists | Guessing share links | 128-bit random token, revocable, `noindex` |
| Accounts | Someone registers another person's email | Unverified email is never shown or trusted; stated on `/privacy` |
| Accounts | Sign-up reveals that an email exists | Accepted: without email there is no neutral path. Limited by IP |
| Web | XSS, framing | CSP with nonce; `img-src 'self' https://image.tmdb.org data: blob:`; `connect-src 'self'`; `frame-ancestors 'none'`; `Permissions-Policy` allows display-capture and microphone for self only |
| Logs | Secrets or personal data | Structured logs; redact cookies, tokens, emails, codes and share tokens |

### 11.1 Import file rules

- Request body limit 5 MB, enforced while streaming, not from `Content-Length`.
- Decide type by content: ZIP signature, or text that parses as CSV or JSON. Never write to disk.
- ZIP: at most 200 entries; read only `watched.csv`, `diary.csv`, `ratings.csv`, `watchlist.csv`, `reviews.csv` at the archive root by exact name; count inflated bytes while streaming and abort past 25 MB total; refuse nested archives and encryption.
- CSV and JSON: UTF-8, at most 10,000 rows, 10 KB per field, known columns only.
- Parsing yields to the event loop so an import cannot stall the server.

### 11.2 Import matching

**Letterboxd.** Column names above are from third-party descriptions; Letterboxd does not publish the export format, and no real export was available to S11: the parser is built from those documented fields and **has not been checked against a real file**. Ratings and reviews also count as watched; the current rating (`ratings.csv`) wins over a diary one; films merge on name and year, because diary links point to the entry, not the film. A single CSV must keep its export name, which is how a watchlist is told from a watched list. Review text is kept on the import row as plain text. Apply never publishes it: it becomes the private note on the title (first 2,000 characters). Apply writes no feed events. A search is films only, one page, at most 5 candidates. A job left in review is cancelled after 30 days. An upstream 429 makes the worker wait without counting a failure. Merge files per film: watched or diary gives completed, watchlist gives want, latest `Watched Date` gives the completion date, rating × 2 maps to 1..10 with no loss. Match by TMDB search on name and year: one exact normalised match within a year is matched, several are ambiguous, none is unmatched.

**AniList.** The account download holds `lists[]` with `series_id`, `series_type`, `score`, `progress` and `notes`, and no titles (field names from the open-source [Ryot importer](https://github.com/IgnisDa/ryot/blob/main/crates/services/importer/anilist/src/lib.rs)). Number codes for `status` (0 current, 1 planning, 2 completed, 3 dropped, 4 paused, 5 repeating), `series_type` (0 anime, 1 manga) and dates (`yyyymmdd`) follow the type definitions of [anilyzer](https://github.com/whoswhip/anilyzer/tree/HEAD/src/lib/types/gdpr). **Unverified:** all of the above and the score scale; no real download was available to S13 and **the parser has not been checked against one**. The scale is taken from the file: any score above 10 means out of 100, otherwise out of 10. Entries of one series become one tracking row; a series is completed only when the file covers every episode. Progress is placed in the mapped season after its offset; a mapping without a season counts from the first episode (long series numbered straight through); a series picked by hand gets no episodes unless it has one season. Series map to TMDB through the bundled dataset. Measured 2026-12-23: 8,301 of 20,997 AniList ids have a TMDB id (TV 72%, OVA 60%, film 39%, ONA 14%, specials 6%). The rest appear as unmatched with a manual search box and a link to their AniList page. Seasons map to TMDB season numbers where present. The dataset has errors (AniList 43, the 1995 film *Ghost in the Shell*, points to a TV entry), which is why nothing is written before the review step.

Manga rows are skipped and counted.

## 12. Deployment and rollback

Two app containers and Postgres behind one public origin, with no public container ports.

| Service | Image | Health |
| --- | --- | --- |
| `nocturne-postgres` | postgres:18, persistent volume, no public port, daily backup, keep 7 | `pg_isready` |
| `nocturne-server` | `apps/server/Dockerfile`, 1 replica, 512 MB | `/api/ready` |
| `nocturne-web` | `apps/web/Dockerfile`, 1 replica, 512 MB | `/health` |

- Images: multi-stage, pinned bases, `bun install --frozen-lockfile`, non-root user, tagged with the git sha. `.dockerignore` excludes docs, e2e evidence and env files.
- **Auto-deploy off.** A push must not release.
- **One server at a time.** `nocturne-server` has 1 replica, update and rollback order `stop-first`, and a 512 MB memory limit. A `start-first` order overlaps two servers, which the in-memory party room does not support (§1). Each deploy is a short outage.
- **Hostname:** one tunnel hostname with the path rule `^/api` → `nocturne-server:3000`, everything else → `nocturne-web:3001`. Give the services no other public route, or the origin becomes reachable around Cloudflare.
- Cloudflare must not cache `/api/*` or HTML.

| Variable | Service | Secret |
| --- | --- | --- |
| `DATABASE_URL`, `BETTER_AUTH_SECRET`, `INTERNAL_PROXY_SECRET`, `TMDB_API_KEY` | server (proxy secret also web) | yes |
| `PUBLIC_ORIGIN`, `CATALOG_MODE`, `TRUSTED_IP_HEADER`, `TURN_ENABLED`, `GIT_SHA` | server | no |
| `TURN_KEY_ID`, `TURN_KEY_API_TOKEN`, `CF_ANALYTICS_TOKEN`, `CF_ACCOUNT_ID` | server, only after §10.3 | yes |
| `INTERNAL_API_URL`, `PUBLIC_ORIGIN`, `TRUSTED_IP_HEADER` | web | no |

Env is validated at start and a missing value stops the process with the variable's name. `SKIP_ENV_VALIDATION` is allowed only at build. No `VITE_` variable may hold a secret.

**Release:** gates pass → back up the database (once it holds data) → deploy server, which runs `migrate` under an advisory lock before listening → `/api/ready` shows the new sha → deploy web → smoke test.

**Rollback:** redeploy the previous sha's images, web first and then server. The previous server works on the new schema because of expand and contract. Restore the backup only for damaged data, since it loses later writes. Taking the site down means stopping the two app services. Rehearse rollback with `scripts/rollback-rehearsal.sh`.

## 13. Test strategy

| Layer | Tool | Covers |
| --- | --- | --- |
| Unit | `bun test` | Pure rules: tracking transitions, CSV and ZIP parsing, matching, limiter windows, protocol validation |
| Integration | `bun test` against real Postgres 18 | Each endpoint through `app.handle`: success, validation, 401, not owner, demo, cross-realm. Races with parallel requests. Real WebSocket clients |
| Migration | script | Empty → latest; previous release with data → latest; previous server against the new schema |
| Contract | recorded shapes, structure only | TMDB client against a local fake server: slow, 429, 500, malformed |
| Web unit | `vitest` with Testing Library | Forms, error mapping, room state machine |
| End to end | Playwright under Node, Chromium, 1440 and 390 px | One journey spec per feature area; two contexts for friends and parties; fake media devices for sharing and voice |
| Accessibility | axe in Playwright, plus keyboard-only specs | Every route in §3 |
| Visual | Playwright screenshots against the design system | Key screens and states |
| Live | the same specs with `BASE_URL`, tagged `@live` | Demo and throwaway accounts that delete themselves |

Rules:

- `bun run verify` runs lint, typecheck of **every** workspace, unit, integration, build and e2e. A check fails if any workspace lacks `check-types`.
- Tests never call TMDB. A separate `bun run smoke:tmdb` does, and skips loudly without a key.
- No fixed sleeps. Clocks are injected. A bug fix starts with a failing test.
- Known gaps: Safari, iOS and Firefox are not automated on this machine. Check by hand or list as not verified.
