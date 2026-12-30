/** S06: tracking, progress and the library. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createApp } from "../../apps/server/src/app";
import { createLimiter } from "../../apps/server/src/http/rate-limit";
import { createActivity } from "../../apps/server/src/modules/activity/service";
import { createImports } from "../../apps/server/src/modules/imports/service";
import { createNotifications } from "../../apps/server/src/modules/notifications/service";
import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { createReviews } from "../../apps/server/src/modules/reviews/service";
import { createTitles } from "../../apps/server/src/modules/titles/service";
import { createTracking } from "../../apps/server/src/modules/tracking/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";
import { fakeKeys, startFakeTmdb } from "../support/fake-tmdb";

const fake = startFakeTmdb();
const day = 86_400_000;
const origin = "http://localhost:3001";
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;

beforeAll(async () => {
	database = await createTestDatabase();
	await migrateDatabase(database.url);
	db = createDb(database.url);
});
afterAll(async () => {
	fake.stop();
	await db.$client.end();
	await database.drop();
});
beforeEach(async () => {
	fake.seen.length = 0;
	fake.state.behave = undefined;
	await db.execute(sql`delete from "user"`);
	await db.execute(sql`delete from titles`);
	await db.execute(sql`delete from rate_limits`);
	for (const id of ["u1", "u2"]) {
		await db.execute(
			sql`insert into "user" (id, name, email, email_verified, created_at, updated_at)
			values (${id}, ${id}, ${`${id}@x.test`}, false, now(), now())`,
		);
	}
});

const unused = async () => Promise.reject(new Error("unused"));

function api() {
	let time = Date.UTC(2026, 11, 1);
	const now = () => time;
	const log = () => {};
	const catalog = createCatalog({
		mode: "live",
		apiKey: fakeKeys.v3,
		apiUrl: fake.url,
		timeoutMs: 500,
		now,
		log,
	});
	const titles = createTitles({ db, source: catalog.details, now, log });
	const app = createApp({
		account: {} as never,
		version: "it",
		publicOrigin: origin,
		catalog,
		titles,
		tracking: createTracking({ db, titles, now }),
		reviews: createReviews({ db, now }),
		lists: {} as never,
		friends: {} as never,
		activity: createActivity({ db }),
		notifications: createNotifications({ db }),
		imports: createImports({ db, match: async () => Promise.reject(new Error("unused")), titles: {} as never, log: () => {} }),
		demo: {} as never,
		parties: {} as never,
		room: {} as never,
		ice: {} as never,
		limiter: createLimiter(db),
		pingDatabase: async () => {},
		authHandler: async () => new Response(),
		getSession: async (headers) => {
			const id = headers.get("cookie");
			return id ? { user: { id, name: id, email: `${id}@x.test` } } : null;
		},
		profiles: { me: unused, update: unused, isHandleAvailable: unused },
		log,
	});

	const call = async (method: string, path: string, body?: unknown, user: string | null = "u1") => {
		const response = await app.handle(
			new Request(`http://localhost/api${path}`, {
				method,
				headers: {
					origin,
					...(user && { cookie: user }),
					...(body !== undefined && { "content-type": "application/json" }),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
		return { status: response.status, body: JSON.parse(await response.text()) };
	};

	/** Opens the title page, which is what stores a title. */
	const open = async (type: "movie" | "tv", id: number) =>
		(await call("GET", `/catalog/titles/${type}/${id}`, undefined, null)).body.id as string;

	return { call, open, titles, advance: (ms: number) => (time += ms) };
}

const rows = async (table: "user_titles" | "episode_watches") =>
	(await db.execute(sql`select * from ${sql.identifier(table)} order by user_id, title_id`)).rows;

describe("S06.1 status rules through the API", () => {
	test("completing an already tracked title sets the completion date (D9)", async () => {
		const { call, open } = api();
		const id = await open("movie", 1396);
		await call("PUT", `/tracking/${id}`, { status: "want" });
		const done = await call("PUT", `/tracking/${id}`, { status: "completed" });
		expect(done.body.tracking).toMatchObject({ status: "completed", completedOn: "2026-12-01" });
	});

	test("completing a series fills the aired episodes only; twice changes nothing", async () => {
		const { call, open, advance } = api();
		const id = await open("tv", 1396);
		const first = await call("PUT", `/tracking/${id}`, { status: "completed" });
		// Season 1 has one episode still to air.
		expect(first.body.watched["1"]).toEqual([1, 2]);
		expect(first.body.watched["2"]).toHaveLength(30);
		const before = await rows("episode_watches");
		advance(day);
		const again = await call("PUT", `/tracking/${id}`, { status: "completed" });
		expect(again.body.tracking.completedOn).toBe("2026-12-01");
		expect(await rows("episode_watches")).toEqual(before);
	});

	test("when episodes cannot be loaded, completing changes nothing", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		fake.state.behave = () => new Response("down", { status: 500 });
		const done = await call("PUT", `/tracking/${id}`, { status: "completed" });
		expect(done.status).toBe(503);
		expect(await rows("user_titles")).toEqual([]);
	});

	test("the last episode of an ended show offers completion and does not force it", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		await db.execute(sql`update titles set upstream_status = 'Ended', episode_count = 32`);
		await call("PUT", `/tracking/${id}/episodes`, { upTo: { season: 2, episode: 29 } });
		expect((await call("GET", `/tracking/${id}`)).body.offerCompletion).toBe(false);
		const last = await call("PUT", `/tracking/${id}/episodes`, {
			season: 2,
			episodes: [30],
			watched: true,
		});
		expect(last.body.offerCompletion).toBe(true);
		expect(last.body.tracking.status).toBe("watching");
	});

	test("removing a title removes its watched episodes", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		await call("PUT", `/tracking/${id}/episodes`, { season: 1, episodes: [1], watched: true });
		const gone = await call("DELETE", `/tracking/${id}`);
		expect(gone.body).toEqual({ tracking: null, watched: {}, offerCompletion: false });
		expect(await rows("user_titles")).toEqual([]);
		expect(await rows("episode_watches")).toEqual([]);
	});
});

describe("S27 QA findings", () => {
	test("L1 adding from a stale tab leaves a series being watched as it is", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		await call("PUT", `/tracking/${id}/episodes`, { season: 1, episodes: [1], watched: true });
		const stale = await call("PUT", `/tracking/${id}`, { status: "want", ifNew: true });
		expect(stale.status).toBe(200);
		expect(stale.body.tracking.status).toBe("watching");
		expect(stale.body.watched).toEqual({ "1": [1] });
		// Choosing it from the menu is still allowed.
		expect((await call("PUT", `/tracking/${id}`, { status: "want" })).body.tracking.status).toBe("want");
	});

	test("L1 adding an untracked title adds it", async () => {
		const { call, open } = api();
		const id = await open("movie", 1396);
		const added = await call("PUT", `/tracking/${id}`, { status: "want", ifNew: true });
		expect(added.body.tracking.status).toBe("want");
	});

	test("L2 rating an untracked title records it as seen, not wanted", async () => {
		const { call, open } = api();
		const film = await open("movie", 1396);
		const series = await open("tv", 1396);
		expect((await call("PUT", `/tracking/${film}`, { rating: 8 })).body.tracking).toMatchObject({
			status: "completed",
			rating: 8,
			completedOn: "2026-12-01",
		});
		expect((await call("PUT", `/tracking/${series}`, { rating: 7 })).body.tracking.status).toBe("watching");
		const feed = (await db.execute(sql`select data from activity_events`)).rows.map((row) => row.data);
		expect(feed).toHaveLength(2);
		for (const data of feed) expect(data).toMatchObject({ action: "rating" });
	});

	test("L2 rating a title already wanted leaves its status", async () => {
		const { call, open } = api();
		const id = await open("movie", 1396);
		await call("PUT", `/tracking/${id}`, { status: "want" });
		expect((await call("PUT", `/tracking/${id}`, { rating: 8 })).body.tracking.status).toBe("want");
	});
});

describe("S06.2 episode progress", () => {
	test("marking up to S2E3 marks all of season 1 and three of season 2", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		const marked = await call("PUT", `/tracking/${id}/episodes`, {
			upTo: { season: 2, episode: 3 },
		});
		expect(marked.status).toBe(200);
		expect(marked.body.watched).toEqual({ "1": [1, 2], "2": [1, 2, 3] });
		expect(marked.body.tracking).toMatchObject({ status: "watching", startedOn: "2026-12-01" });
	});

	test("season progress is independent per season", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		const put = (body: unknown) => call("PUT", `/tracking/${id}/episodes`, body);
		await put({ season: 2, episodes: [1, 5], watched: true });
		await put({ season: 1, episodes: [1], watched: true });
		const after = await put({ season: 1, episodes: [1], watched: false });
		expect(after.body.watched).toEqual({ "2": [1, 5] });
	});

	test("an unaired or unknown episode is 422 and changes nothing", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		for (const body of [
			{ season: 1, episodes: [1, 3], watched: true },
			{ season: 1, episodes: [99], watched: true },
			{ upTo: { season: 1, episode: 99 } },
		]) {
			expect((await call("PUT", `/tracking/${id}/episodes`, body)).status).toBe(422);
		}
		expect(await rows("user_titles")).toEqual([]);
	});

	test("unmarking on an untracked title does not start tracking it", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		const off = await call("PUT", `/tracking/${id}/episodes`, {
			season: 1,
			episodes: [1],
			watched: false,
		});
		expect(off.body.tracking).toBeNull();
		expect(await rows("user_titles")).toEqual([]);
	});

	test("films have no episodes", async () => {
		const { call, open } = api();
		const id = await open("movie", 1396);
		const response = await call("PUT", `/tracking/${id}/episodes`, {
			season: 1,
			episodes: [1],
			watched: true,
		});
		expect(response.status).toBe(422);
	});
});

describe("S06.3 invalid writes are 422 and change nothing", () => {
	const bodies: [string, unknown, string?][] = [
		["rating 0", { rating: 0 }],
		["rating 11", { rating: 11 }],
		["rating 7.5", { rating: 7.5 }],
		["unknown status", { status: "seen" }],
		["unknown field", { status: "want", userId: "u2" }],
		["empty body", {}],
		["negative episode", { season: 1, episodes: [-1], watched: true }, "/episodes"],
		["negative season", { season: -1, episodes: [1], watched: true }, "/episodes"],
		["negative upTo", { upTo: { season: 1, episode: -2 } }, "/episodes"],
		["both forms", { season: 1, episodes: [1], watched: true, upTo: { season: 1, episode: 1 } }, "/episodes"],
		["unknown episode field", { season: 1, episodes: [1], watched: true, at: "now" }, "/episodes"],
	];
	for (const [name, body, suffix = ""] of bodies) {
		test(name, async () => {
			const { call, open } = api();
			const id = await open("tv", 1396);
			await call("PUT", `/tracking/${id}`, { status: "on_hold", rating: 5 });
			const before = [await rows("user_titles"), await rows("episode_watches")];
			const response = await call("PUT", `/tracking/${id}${suffix}`, body);
			expect(response.status).toBe(422);
			expect([await rows("user_titles"), await rows("episode_watches")]).toEqual(before);
		});
	}

	test("a title that does not exist is 404", async () => {
		const { call } = api();
		expect((await call("PUT", "/tracking/nope", { status: "want" })).status).toBe(404);
	});

	test("writes are limited to 120 a minute per user", async () => {
		const { call, open } = api();
		const id = await open("movie", 1396);
		for (let i = 0; i < 120; i++) await call("PUT", `/tracking/${id}`, { rating: 5 });
		expect((await call("PUT", `/tracking/${id}`, { rating: 5 })).status).toBe(429);
		expect((await call("PUT", `/tracking/${id}`, { rating: 5 }, "u2")).status).toBe(200);
	});
});

describe("S06.4 tracking is private", () => {
	test("a visitor is refused and one user cannot read or change another's", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		await call("PUT", `/tracking/${id}`, { status: "watching", rating: 9, notes: "mine" });
		await call("PUT", `/tracking/${id}/episodes`, { season: 1, episodes: [1], watched: true });
		const mine = [await rows("user_titles"), await rows("episode_watches")];

		expect((await call("GET", `/tracking/${id}`, undefined, null)).status).toBe(401);
		const theirs = await call("GET", `/tracking/${id}`, undefined, "u2");
		expect(theirs.body).toEqual({ tracking: null, watched: {}, offerCompletion: false });
		expect((await call("GET", "/library", undefined, "u2")).body.items).toEqual([]);
		expect((await call("GET", "/library/continue", undefined, "u2")).body.items).toEqual([]);
		expect((await call("GET", "/library/counts", undefined, "u2")).body.all).toBe(0);
		await call("DELETE", `/tracking/${id}`, undefined, "u2");
		await call("PUT", `/tracking/${id}/episodes`, { season: 1, episodes: [1], watched: false }, "u2");

		expect([await rows("user_titles"), await rows("episode_watches")]).toEqual(mine);
	});
});

describe("S06.5 concurrent writes", () => {
	test("two tabs updating different fields lose neither change", async () => {
		const { call, open } = api();
		const id = await open("movie", 1396);
		for (let round = 0; round < 8; round++) {
			await db.execute(sql`delete from user_titles`);
			// Untracked on even rounds, so creating the row races too.
			if (round % 2) await call("PUT", `/tracking/${id}`, { status: "want" });
			await Promise.all([
				call("PUT", `/tracking/${id}`, { rating: 7 }),
				call("PUT", `/tracking/${id}`, { status: "on_hold" }),
				call("PUT", `/tracking/${id}`, { notes: "both" }),
			]);
			expect((await call("GET", `/tracking/${id}`)).body.tracking).toMatchObject({
				rating: 7,
				status: "on_hold",
				notes: "both",
			});
		}
	});
});

describe("S06.6 catalogue refresh", () => {
	test("refreshing a title's episodes keeps watched marks", async () => {
		const { call, open, titles, advance } = api();
		const id = await open("tv", 1396);
		await call("PUT", `/tracking/${id}/episodes`, { upTo: { season: 2, episode: 3 } });
		const before = await rows("episode_watches");

		advance(2 * day);
		await titles.season(1396, 1);
		await titles.season(1396, 2);
		await titles.settled();
		expect(fake.seen.filter((r) => r.path === "/tv/1396/season/1").length).toBeGreaterThan(1);
		expect(await rows("episode_watches")).toEqual(before);

		advance(200 * day);
		fake.state.behave = () => new Response("down", { status: 500 });
		await titles.retain();
		expect(await rows("episode_watches")).toEqual(before);
		const library = await call("GET", "/library?status=watching");
		expect(library.body.items[0]).toMatchObject({ unavailable: true, watched: 5 });
	});
});

describe("S06.7 library", () => {
	const all = ["want", "watching", "completed", "on_hold", "dropped"] as const;

	/** 200 titles with a known spread of status, type, name and dates. */
	async function seed() {
		const expected = Array.from({ length: 200 }, (_, i) => ({
			id: `t${String(i).padStart(3, "0")}`,
			status: all[(i * 7) % 5] as string,
			type: (["movie", "tv", "anime"] as const)[i % 3] as string,
			name: `Title ${String((i * 37) % 200).padStart(3, "0")}`,
			rating: i % 11 === 0 ? null : (i % 10) + 1,
			released: `${1900 + ((i * 13) % 200)}-01-01`,
			// Groups of four share a timestamp, so paging needs its tie-break.
			updated: new Date(Date.UTC(2026, 0, 1, 0, Math.floor(i / 4))).toISOString(),
		}));
		for (const [i, t] of expected.entries()) {
			await db.execute(sql`insert into titles
				(id, source, media_type, external_id, is_anime, name, original_name, release_date, refreshed_at)
				values (${t.id}, 'tmdb', ${t.type === "movie" ? "movie" : "tv"}, ${i + 1}, ${t.type === "anime"},
				${t.name}, ${t.name}, ${t.released}, now())`);
			await db.execute(sql`insert into user_titles (user_id, title_id, status, rating, updated_at)
				values ('u1', ${t.id}, ${t.status}, ${t.rating}, ${t.updated})`);
		}
		return expected;
	}

	async function everyPage(call: ReturnType<typeof api>["call"], query: string) {
		const items: { titleId: string }[] = [];
		let cursor: string | null = null;
		do {
			const page: { status: number; body: { items: typeof items; nextCursor: string | null } } =
				await call("GET", `/library?${query}${cursor ? `&cursor=${cursor}` : ""}`);
			expect(page.status).toBe(200);
			expect(page.body.items.length).toBeLessThanOrEqual(24);
			items.push(...page.body.items);
			cursor = page.body.nextCursor;
		} while (cursor);
		return items.map((item) => item.titleId);
	}

	test("filters, sort, counts and paging agree with the data for 200 titles", async () => {
		const expected = await seed();
		const { call } = api();
		type Row = (typeof expected)[number];
		const by = (value: (t: Row) => string | number, down: boolean) => (a: Row, b: Row) => {
			const [x, y] = [value(a), value(b)];
			if (x !== y) return (x < y ? -1 : 1) * (down ? -1 : 1);
			return a.id < b.id ? -1 : 1;
		};
		const sorts = {
			updated: by((t) => t.updated, true),
			name: by((t) => t.name, false),
			rating: by((t) => t.rating ?? 0, true),
			released: by((t) => t.released, true),
		};
		for (const status of [undefined, ...all]) {
			for (const type of [undefined, "movie", "tv", "anime"]) {
				for (const [sort, compare] of Object.entries(sorts)) {
					const query = new URLSearchParams({
						sort,
						...(status && { status }),
						...(type && { type }),
					});
					const want = expected
						.filter((t) => (!status || t.status === status) && (!type || t.type === type))
						.sort(compare)
						.map((t) => t.id);
					expect(await everyPage(call, query.toString())).toEqual(want);
				}
			}
		}
		for (const type of [undefined, "movie", "tv", "anime"]) {
			const counts = await call("GET", `/library/counts${type ? `?type=${type}` : ""}`);
			const of = expected.filter((t) => !type || t.type === type);
			expect(counts.body).toEqual({
				all: of.length,
				...Object.fromEntries(all.map((s) => [s, of.filter((t) => t.status === s).length])),
			});
		}
	}, 60_000);

	test("bad filters and cursors are 422", async () => {
		const { call } = api();
		for (const query of ["status=seen", "type=book", "sort=x", "limit=51", "cursor=abc", "extra=1"]) {
			expect((await call("GET", `/library?${query}`)).status).toBe(422);
		}
	});

	test("continue watching names the next aired episode of each series in progress", async () => {
		const { call, open } = api();
		const id = await open("tv", 1396);
		await call("PUT", `/tracking/${id}/episodes`, { upTo: { season: 1, episode: 2 } });
		const [item] = (await call("GET", "/library/continue")).body.items;
		// Season 1 episode 3 has not aired: the next one is in season 2.
		expect(item).toMatchObject({
			titleId: id,
			name: "The Chemistry Series",
			watched: 2,
			total: 33,
			next: { season: 2, episode: 1, name: "Part 1" },
		});
		await call("PUT", `/tracking/${id}`, { status: "on_hold" });
		expect((await call("GET", "/library/continue")).body.items).toEqual([]);
	});
});
