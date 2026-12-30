/** S10: activity and notifications (c04). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createApp } from "../../apps/server/src/app";
import { createLimiter } from "../../apps/server/src/http/rate-limit";
import { createActivity } from "../../apps/server/src/modules/activity/service";
import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { createImports } from "../../apps/server/src/modules/imports/service";
import { createFriends } from "../../apps/server/src/modules/friends/service";
import { createLists } from "../../apps/server/src/modules/lists/service";
import { createNotifications } from "../../apps/server/src/modules/notifications/service";
import { createProfileService } from "../../apps/server/src/modules/profile/service";
import { createReviews } from "../../apps/server/src/modules/reviews/service";
import { createTitles } from "../../apps/server/src/modules/titles/service";
import { createTracking } from "../../apps/server/src/modules/tracking/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";

const origin = "http://localhost:3001";
const minute = 60_000;
const day = 86_400_000;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;

beforeAll(async () => {
	database = await createTestDatabase();
	await migrateDatabase(database.url);
	db = createDb(database.url);
});
afterAll(async () => {
	await db.$client.end();
	await database.drop();
});

const people = { amy: "user", bob: "user", cal: "user", eve: "user", d1: "demo" } as const;
type Person = keyof typeof people;

beforeEach(async () => {
	await db.execute(sql`delete from "user"`);
	await db.execute(sql`delete from titles`);
	await db.execute(sql`delete from rate_limits`);
	for (const [id, kind] of Object.entries(people)) {
		await db.execute(
			sql`insert into "user" (id, name, email, email_verified, created_at, updated_at)
			values (${id}, ${`Name ${id}`}, ${`${id}@x.test`}, false, now(), now())`,
		);
		await db.execute(
			sql`insert into user_profile (user_id, kind, handle) values (${id}, ${kind}, ${`h_${id}`})`,
		);
	}
});

type Item = Record<string, any>;

function api() {
	const clock = { now: Date.parse("2026-06-01T12:00:00Z") };
	const now = () => clock.now;
	const log = () => {};
	const catalog = createCatalog({ mode: "fixtures", log });
	const titles = createTitles({ db, source: catalog.details, log, now });
	const notifications = createNotifications({ db, now });
	const app = createApp({
		account: {} as never,
		version: "it",
		publicOrigin: origin,
		catalog,
		titles,
		tracking: createTracking({ db, titles, now }),
		reviews: createReviews({ db, now }),
		lists: createLists({ db, now }),
		friends: createFriends({ db, now }),
		activity: createActivity({ db }),
		notifications,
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
			return id ? { user: { id, name: `Name ${id}`, email: `${id}@x.test` } } : null;
		},
		profiles: createProfileService(db),
		log,
	});

	const call = async (method: string, path: string, user: Person | null = "amy", body?: unknown) => {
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
	const titleId = async (type: "movie" | "tv", id: number): Promise<string> =>
		(await call("GET", `/catalog/titles/${type}/${id}`)).body.id;
	const ask = (from: Person, to: Person) =>
		call("POST", "/friends/requests", from, { handle: `h_${to}` });
	const befriend = async (a: Person, b: Person) => {
		await ask(a, b);
		await call("POST", `/friends/requests/${a}/accept`, b);
	};
	const feed = async (user: Person, scope: "friends" | "me" = "friends"): Promise<Item[]> =>
		(await call("GET", `/activity?scope=${scope}`, user)).body.items;
	const inbox = async (user: Person): Promise<Item[]> =>
		(await call("GET", "/notifications", user)).body.items;
	const unread = async (user: Person): Promise<number> => (await call("GET", "/me", user)).body.unread;
	/** One of each: a tracked film, a review and a list. */
	const act = async (user: Person) => {
		const film = await titleId("movie", 900000101);
		await call("PUT", `/tracking/${film}`, user, { status: "completed" });
		await call("PUT", `/titles/${film}/review`, user, { body: "Good.", containsSpoilers: false });
		await call("POST", "/lists", user, { name: `${user} films` });
	};

	return { clock, call, titleId, ask, befriend, feed, inbox, unread, act, notifications };
}

const summary = (items: Item[]) => items.map((i) => `${i.handle}:${i.type}`);

describe("the feed", () => {
	test("S10.1 a friend's tracking, review and list events appear (D6)", async () => {
		const { befriend, act, feed, clock } = api();
		await befriend("amy", "bob");
		await act("bob");
		clock.now += minute;
		const items = await feed("amy");
		expect(summary(items).sort()).toEqual(["h_bob:list", "h_bob:review", "h_bob:tracked"]);
		expect(items.find((i) => i.type === "list")?.list?.name).toBe("bob films");
		expect(items.find((i) => i.type === "tracked")).toMatchObject({
			title: { mediaType: "movie", tmdbId: 900000101, poster: expect.any(String) },
			status: "completed",
		});
		expect(JSON.stringify(items)).not.toContain("@x.test");
		// The diary is the caller's own, and the feed is not.
		expect(await feed("amy", "me")).toEqual([]);
		expect(summary(await feed("bob", "me"))).toHaveLength(3);
		expect(await feed("bob")).toEqual([]);
	});

	test("S10.1 a stranger's events do not appear", async () => {
		const { act, feed } = api();
		await act("bob");
		expect(await feed("amy")).toEqual([]);
	});

	test("S10.1 a pending request shows nothing", async () => {
		const { ask, act, feed } = api();
		await ask("amy", "bob");
		await act("bob");
		expect(await feed("amy")).toEqual([]);
	});

	test("S10.1 a blocked person's events do not appear, either way round", async () => {
		const { befriend, act, feed, call } = api();
		await befriend("amy", "bob");
		await act("bob");
		await act("amy");
		// A block removes the friendship; put one back to prove the feed checks blocks itself.
		await db.execute(sql`insert into blocks (blocker_id, blocked_id) values ('amy', 'bob')`);
		expect(await feed("amy")).toEqual([]);
		expect(await feed("bob")).toEqual([]);
		await db.execute(sql`delete from blocks`);
		await call("PUT", "/blocks/bob", "amy");
		expect(await feed("amy")).toEqual([]);
	});

	test("S10.1 a former friend's events do not appear", async () => {
		const { befriend, act, feed, call } = api();
		await befriend("amy", "bob");
		await act("bob");
		await call("DELETE", "/friends/bob", "amy");
		expect(await feed("amy")).toEqual([]);
	});

	test("S10.1 a private person's events do not appear, but stay in their own diary", async () => {
		const { befriend, act, feed, call } = api();
		await befriend("amy", "bob");
		await act("bob");
		await call("PATCH", "/me/profile", "bob", { activityVisibility: "private" });
		expect(await feed("amy")).toEqual([]);
		expect(await feed("bob", "me")).toHaveLength(3);
	});

	test("S10.1 a demo sandbox never sees a real person, even with a forged friendship", async () => {
		const { act, feed } = api();
		await act("bob");
		await db.execute(
			sql`insert into friendships (user_a, user_b, requested_by, status) values ('bob', 'd1', 'bob', 'accepted')`,
		);
		expect(await feed("d1")).toEqual([]);
	});

	test("S10.2 rapid status changes to one title within 10 minutes collapse into one event", async () => {
		const { call, titleId, feed, clock } = api();
		const film = await titleId("movie", 900000101);
		for (const change of [{ status: "want" }, { status: "watching" }, { status: "dropped" }]) {
			await call("PUT", `/tracking/${film}`, "amy", change);
			clock.now += 3 * minute;
		}
		await call("PUT", `/tracking/${film}`, "amy", { rating: 7 });
		let diary = await feed("amy", "me");
		expect(diary).toHaveLength(1);
		expect(diary[0]).toMatchObject({ status: "dropped", action: "rating", rating: 7 });
		// The window is counted from the first event, so it does not move.
		clock.now += 2 * minute;
		await call("PUT", `/tracking/${film}`, "amy", { status: "completed" });
		diary = await feed("amy", "me");
		expect(diary.map((i) => i.status)).toEqual(["completed", "dropped"]);
	});

	test("S10.2 marking a season gives one event, and repeating it none", async () => {
		const { call, titleId, feed, clock } = api();
		const series = await titleId("tv", 900000201);
		const season = (await call("GET", "/catalog/titles/tv/900000201/seasons/1")).body;
		const numbers = season.episodes.filter((e: Item) => e.aired).map((e: Item) => e.number);
		expect(numbers.length).toBeGreaterThan(1);
		const mark = () =>
			call("PUT", `/tracking/${series}/episodes`, "amy", {
				season: 1,
				episodes: numbers,
				watched: true,
			});
		expect((await mark()).status).toBe(200);
		let diary = await feed("amy", "me");
		expect(diary).toHaveLength(1);
		expect(diary[0]).toMatchObject({
			action: "episodes",
			season: 1,
			episode: Math.max(...numbers),
			count: numbers.length,
		});
		clock.now += 20 * minute;
		await mark();
		await call("PUT", `/tracking/${series}`, "amy", { status: diary[0]?.status });
		await call("PUT", `/tracking/${series}`, "amy", { notes: "private note" });
		diary = await feed("amy", "me");
		expect(diary).toHaveLength(1);
		expect(JSON.stringify(diary)).not.toContain("private note");
	});

	test("an edited review adds no event; removing it or the title takes its events away", async () => {
		const { call, titleId, feed } = api();
		const film = await titleId("movie", 900000101);
		const review = (body: string) =>
			call("PUT", `/titles/${film}/review`, "amy", { body, containsSpoilers: false });
		await review("One.");
		await review("Two.");
		expect(summary(await feed("amy", "me"))).toEqual(["h_amy:review"]);
		await call("DELETE", `/titles/${film}/review`, "amy");
		expect(await feed("amy", "me")).toEqual([]);
		await call("PUT", `/tracking/${film}`, "amy", { status: "want" });
		await call("DELETE", `/tracking/${film}`, "amy");
		expect(await feed("amy", "me")).toEqual([]);
		const list = (await call("POST", "/lists", "amy", { name: "Gone" })).body;
		await call("DELETE", `/lists/${list.id}`, "amy");
		expect(await feed("amy", "me")).toEqual([]);
	});

	test("S10.5 paging is stable while new events arrive", async () => {
		const { call, feed, clock } = api();
		const create = (name: string) => call("POST", "/lists", "amy", { name });
		for (const name of ["a", "b", "c"]) await create(name);
		clock.now += minute;
		for (const name of ["d", "e"]) await create(name);
		const all = (await feed("amy", "me")).map((i) => i.id);
		const first = (await call("GET", "/activity?scope=me&limit=2", "amy")).body;
		clock.now += minute;
		await create("new");
		const seen = first.items.map((i: Item) => i.id);
		let cursor = first.nextCursor;
		while (cursor) {
			const page = (await call("GET", `/activity?scope=me&limit=2&cursor=${cursor}`, "amy")).body;
			seen.push(...page.items.map((i: Item) => i.id));
			cursor = page.nextCursor;
		}
		expect(seen).toEqual(all);
		expect((await call("GET", "/activity?scope=me&cursor=nonsense", "amy")).status).toBe(422);
		expect((await call("GET", "/activity?scope=all", "amy")).status).toBe(422);
		expect((await call("GET", "/activity?scope=me", null)).status).toBe(401);
	});
});

describe("notifications", () => {
	test("S10.3 a request and an acceptance each notify once, even when retried", async () => {
		const { ask, call, inbox, unread } = api();
		await Promise.all([ask("amy", "bob"), ask("amy", "bob")]);
		await ask("amy", "bob");
		expect(summary(await inbox("bob"))).toEqual(["h_amy:friend_request"]);
		expect(await unread("bob")).toBe(1);
		const accept = () => call("POST", "/friends/requests/amy/accept", "bob");
		await Promise.all([accept(), accept()]);
		await accept();
		expect(summary(await inbox("amy"))).toEqual(["h_bob:friend_accept"]);
		expect(await inbox("bob")).toHaveLength(1);
		expect(JSON.stringify(await inbox("amy"))).not.toContain("@x.test");
	});

	test("S10.3 asking back accepts, and notifies the first asker once", async () => {
		const { ask, inbox } = api();
		await ask("amy", "bob");
		await ask("bob", "amy");
		await ask("bob", "amy");
		expect(summary(await inbox("amy"))).toEqual(["h_bob:friend_accept"]);
		expect(summary(await inbox("bob"))).toEqual(["h_amy:friend_request"]);
	});

	test("a withdrawn, declined or blocked request leaves no notification, and resending gives one", async () => {
		const { ask, call, inbox } = api();
		await ask("amy", "bob");
		await call("DELETE", "/friends/requests/bob", "amy");
		expect(await inbox("bob")).toEqual([]);
		await ask("amy", "bob");
		await ask("amy", "bob");
		expect(await inbox("bob")).toHaveLength(1);
		await call("DELETE", "/friends/requests/amy", "bob");
		expect(await inbox("bob")).toEqual([]);
		await ask("cal", "bob");
		await call("PUT", "/blocks/cal", "bob");
		expect(await inbox("bob")).toEqual([]);
	});

	test("S10.4 mark one and mark all update the badge", async () => {
		const { ask, call, inbox, unread } = api();
		await ask("amy", "cal");
		await ask("bob", "cal");
		expect(await unread("cal")).toBe(2);
		const [one] = await inbox("cal");
		const marked = await call("POST", "/notifications/read", "cal", { ids: [one?.id] });
		expect(marked.body).toEqual({ unread: 1 });
		expect(await unread("cal")).toBe(1);
		expect((await inbox("cal")).map((i) => i.read).sort()).toEqual([false, true]);
		await call("POST", "/notifications/read", "cal", { all: true });
		expect(await unread("cal")).toBe(0);
	});

	test("S10.4 nobody can read or mark another's notification", async () => {
		const { ask, call, inbox, unread } = api();
		await ask("amy", "bob");
		const [theirs] = await inbox("bob");
		expect(await inbox("cal")).toEqual([]);
		const tried = await call("POST", "/notifications/read", "cal", { ids: [theirs?.id] });
		expect(tried.status).toBe(404);
		await call("POST", "/notifications/read", "cal", { all: true });
		expect(await unread("bob")).toBe(1);
		for (const body of [{}, { ids: [] }, { all: false }, { all: true, ids: ["x"] }]) {
			expect((await call("POST", "/notifications/read", "bob", body)).status).toBe(422);
		}
		expect((await call("GET", "/notifications", null)).status).toBe(401);
	});

	test("S10.5 notification pages are stable while new ones arrive", async () => {
		const { ask, call, inbox, clock } = api();
		await ask("amy", "cal");
		await ask("bob", "cal");
		const all = (await inbox("cal")).map((i) => i.id);
		const first = (await call("GET", "/notifications?limit=1", "cal")).body;
		clock.now += minute;
		await ask("eve", "cal");
		const next = (await call("GET", `/notifications?limit=1&cursor=${first.nextCursor}`, "cal")).body;
		expect([...first.items, ...next.items].map((i: Item) => i.id)).toEqual(all);
		expect(next.nextCursor).toBeNull();
	});

	test("read notifications go after 90 days; unread ones stay", async () => {
		const { ask, call, inbox, clock, notifications } = api();
		await ask("amy", "cal");
		await call("POST", "/notifications/read", "cal", { all: true });
		await ask("bob", "cal");
		clock.now += 91 * day;
		await notifications.retain();
		expect(summary(await inbox("cal"))).toEqual(["h_bob:friend_request"]);
	});
});

describe("S10.6 a failed change leaves nothing behind", () => {
	/** Fails at commit, after the change and what it announces are both written. */
	const failingCommit = async (table: string, work: () => Promise<void>) => {
		await db.execute(
			sql`create or replace function s10_fail() returns trigger language plpgsql as $$ begin raise exception 's10'; end $$`,
		);
		await db.execute(
			sql.raw(
				`create constraint trigger s10_fail after insert or update on ${table} deferrable initially deferred for each row execute function s10_fail()`,
			),
		);
		try {
			await work();
		} finally {
			await db.execute(sql.raw(`drop trigger s10_fail on ${table}`));
		}
	};
	const count = async (table: string) =>
		Number((await db.execute(sql.raw(`select count(*) as n from ${table}`))).rows[0]?.n);

	test("no event when tracking, a review or a list fails to save", async () => {
		const { call, titleId } = api();
		const film = await titleId("movie", 900000101);
		await failingCommit("user_titles", async () => {
			expect((await call("PUT", `/tracking/${film}`, "amy", { status: "want" })).status).toBe(500);
		});
		await failingCommit("reviews", async () => {
			const saved = await call("PUT", `/titles/${film}/review`, "amy", {
				body: "x",
				containsSpoilers: false,
			});
			expect(saved.status).toBe(500);
		});
		await failingCommit("lists", async () => {
			expect((await call("POST", "/lists", "amy", { name: "x" })).status).toBe(500);
		});
		expect(await count("activity_events")).toBe(0);
	});

	test("no change when its event cannot be written", async () => {
		const { call, titleId } = api();
		const film = await titleId("movie", 900000101);
		await failingCommit("activity_events", async () => {
			expect((await call("PUT", `/tracking/${film}`, "amy", { status: "want" })).status).toBe(500);
			await call("PUT", `/titles/${film}/review`, "amy", { body: "x", containsSpoilers: false });
			await call("POST", "/lists", "amy", { name: "x" });
		});
		for (const table of ["user_titles", "reviews", "lists"]) expect(await count(table)).toBe(0);
	});

	test("no notification when a request or acceptance fails", async () => {
		const { ask, call } = api();
		await failingCommit("friendships", async () => {
			expect((await ask("amy", "bob")).status).toBe(500);
		});
		expect(await count("notifications")).toBe(0);
		await ask("amy", "bob");
		await failingCommit("friendships", async () => {
			expect((await call("POST", "/friends/requests/amy/accept", "bob")).status).toBe(500);
		});
		expect(await count("notifications")).toBe(1);
	});
});
