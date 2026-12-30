/** S07: ratings and reviews. */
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

/** Real readers u1 and u2, two demo sandboxes and one cast friend. */
const people = { u1: "user", u2: "user", d1: "demo", d2: "demo", c1: "cast" } as const;
type Person = keyof typeof people;

beforeEach(async () => {
	await db.execute(sql`delete from "user"`);
	await db.execute(sql`delete from titles`);
	await db.execute(sql`delete from rate_limits`);
	for (const [id, kind] of Object.entries(people)) {
		await db.execute(
			sql`insert into "user" (id, name, email, email_verified, created_at, updated_at)
			values (${id}, ${id}, ${`${id}@x.test`}, false, now(), now())`,
		);
		await db.execute(
			sql`insert into user_profile (user_id, kind, handle) values (${id}, ${kind}, ${`h_${id}`})`,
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

	const call = async (method: string, path: string, user: Person | null = "u1", body?: unknown) => {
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

	const open = async () =>
		(await call("GET", "/catalog/titles/movie/1396", null)).body.id as string;
	const write = (titleId: string, user: Person, body = "Good.", containsSpoilers = false) =>
		call("PUT", `/titles/${titleId}/review`, user, { body, containsSpoilers });
	const list = async (titleId: string, user: Person | null = null, query = "") =>
		(await call("GET", `/titles/${titleId}/reviews${query}`, user)).body;
	/** Every handle this viewer can see, their own included. */
	const seenBy = async (titleId: string, user: Person | null) => {
		const page = await list(titleId, user);
		return [...(page.mine ? [page.mine] : []), ...page.items]
			.map((r: { handle: string }) => r.handle)
			.sort();
	};

	return { call, open, write, list, seenBy, titles, advance: (ms: number) => (time += ms) };
}

const stored = async () =>
	(await db.execute(sql`select * from reviews order by user_id`)).rows;

describe("S07.1 one review per person per title", () => {
	test("parallel first saves leave one review", async () => {
		const { open, write } = api();
		const titleId = await open();
		const answers = await Promise.all(
			Array.from({ length: 10 }, (_, i) => write(titleId, "u1", `take ${i}`)),
		);
		expect(answers.map((a) => a.status)).toEqual(Array(10).fill(200));
		expect(await stored()).toHaveLength(1);
	});

	test("editing updates the review and keeps its identity", async () => {
		const { open, write, list, advance } = api();
		const titleId = await open();
		const first = (await write(titleId, "u1", "First.")).body;
		advance(60_000);
		const second = (await write(titleId, "u1", "  Second.  ", true)).body;
		expect(second).toMatchObject({ id: first.id, body: "Second.", containsSpoilers: true });
		expect(second.createdAt).toBe(first.createdAt);
		expect(second.updatedAt).not.toBe(first.updatedAt);
		expect((await list(titleId, "u1")).mine.body).toBe("Second.");
		expect(await stored()).toHaveLength(1);
	});

	test("an empty, over-long or unknown-field review is refused", async () => {
		const { open, write, call } = api();
		const titleId = await open();
		expect((await write(titleId, "u1", "   \n ")).status).toBe(422);
		expect((await write(titleId, "u1", "x".repeat(5001))).status).toBe(422);
		const extra = { body: "Hi", containsSpoilers: false, userId: "u2" };
		expect((await call("PUT", `/titles/${titleId}/review`, "u1", extra)).status).toBe(422);
		expect(await stored()).toHaveLength(0);
		expect((await write(titleId, "u1", "x".repeat(5000))).status).toBe(200);
		expect((await write(titleId, "u1", "a\u0000b")).body.body).toBe("ab");
	});

	test("an unknown title is 404 and a visitor cannot write", async () => {
		const { open, write, call } = api();
		expect((await write("nope", "u1")).status).toBe(404);
		expect((await call("GET", "/titles/nope/reviews", null)).status).toBe(404);
		const titleId = await open();
		const body = { body: "Hi", containsSpoilers: false };
		expect((await call("PUT", `/titles/${titleId}/review`, null, body)).status).toBe(401);
	});

	test("review writes are limited to 30 an hour", async () => {
		const { open, write } = api();
		const titleId = await open();
		for (let i = 0; i < 30; i++) await write(titleId, "u1", `take ${i}`);
		expect((await write(titleId, "u1", "one more")).status).toBe(429);
		expect((await write(titleId, "u2")).status).toBe(200);
	});
});

describe("S07.2 the rating comes from tracking", () => {
	test("changing the rating in the library changes the number on the review", async () => {
		const { open, write, call, list } = api();
		const titleId = await open();
		await write(titleId, "u1");
		expect((await list(titleId)).items[0].rating).toBeNull();
		await call("PUT", `/tracking/${titleId}`, "u1", { rating: 6 });
		expect((await list(titleId)).items[0].rating).toBe(6);
		await call("PUT", `/tracking/${titleId}`, "u1", { rating: 9 });
		expect((await list(titleId)).items[0].rating).toBe(9);
		expect((await list(titleId, "u1")).mine.rating).toBe(9);
		// Removing the title from the library keeps the words and drops the number.
		await call("DELETE", `/tracking/${titleId}`, "u1");
		expect((await list(titleId)).items[0]).toMatchObject({ body: "Good.", rating: null });
	});
});

describe("S07.3 text stays text", () => {
	test("script and HTML are stored and returned exactly as typed", async () => {
		const { open, write, list } = api();
		const titleId = await open();
		const hostile = '<script>alert(1)</script> <img src=x onerror="alert(2)"> &amp; <b>bold</b>';
		await write(titleId, "u1", hostile);
		expect((await list(titleId)).items[0].body).toBe(hostile);
	});
});

describe("S07.4 realms", () => {
	test("real readers and visitors never see demo or cast reviews", async () => {
		const { open, write, seenBy, list } = api();
		const titleId = await open();
		for (const who of ["u1", "u2", "d1", "d2", "c1"] as const) await write(titleId, who);
		for (const viewer of [null, "u1", "u2"] as const) {
			expect(await seenBy(titleId, viewer)).toEqual(["h_u1", "h_u2"]);
		}
		expect(JSON.stringify(await list(titleId))).not.toMatch(/x\.test|"userId"|h_d|h_c/);
	});

	test("a demo sandbox sees the cast and itself only", async () => {
		const { open, write, seenBy } = api();
		const titleId = await open();
		for (const who of ["u1", "d1", "d2", "c1"] as const) await write(titleId, who);
		expect(await seenBy(titleId, "d1")).toEqual(["h_c1", "h_d1"]);
		expect(await seenBy(titleId, "d2")).toEqual(["h_c1", "h_d2"]);
	});
});

describe("S07.5 someone else's review", () => {
	test("cannot be deleted or edited: 404, and it is unchanged", async () => {
		const { open, write, call } = api();
		const titleId = await open();
		const theirs = (await write(titleId, "u1", "Mine.")).body.id;
		const before = await stored();
		expect((await call("DELETE", `/titles/${titleId}/review`, "u2")).status).toBe(404);
		// No route addresses a review by id or by author.
		const change = { body: "Hijacked", containsSpoilers: false };
		for (const path of [`/reviews/${theirs}`, `/titles/${titleId}/reviews/${theirs}`]) {
			for (const method of ["PUT", "PATCH", "DELETE"]) {
				expect((await call(method, path, "u2", change)).status).toBe(404);
			}
		}
		expect(await stored()).toEqual(before);
	});

	test("your own can be deleted once", async () => {
		const { open, write, call, list } = api();
		const titleId = await open();
		await write(titleId, "u1");
		expect((await call("DELETE", `/titles/${titleId}/review`, "u1")).status).toBe(200);
		expect((await list(titleId, "u1")).mine).toBeNull();
		expect((await call("DELETE", `/titles/${titleId}/review`, "u1")).status).toBe(404);
	});
});

describe("S07 paging and retention", () => {
	test("newest first, paged without repeats", async () => {
		const { open, write, list, advance } = api();
		const titleId = await open();
		for (const who of ["u1", "u2"] as const) {
			await write(titleId, who);
			advance(1000);
		}
		const first = await list(titleId, null, "?limit=1");
		expect(first.items.map((r: { handle: string }) => r.handle)).toEqual(["h_u2"]);
		const second = await list(titleId, null, `?limit=1&cursor=${first.nextCursor}`);
		expect(second.items.map((r: { handle: string }) => r.handle)).toEqual(["h_u1"]);
		expect(second.nextCursor).toBeNull();
	});

	test("reviews written at the same instant are all paged once", async () => {
		const { open, write, list } = api();
		const titleId = await open();
		await write(titleId, "u1");
		await write(titleId, "u2");
		const first = await list(titleId, null, "?limit=1");
		const second = await list(titleId, null, `?limit=1&cursor=${first.nextCursor}`);
		expect([first.items[0].handle, second.items[0].handle].sort()).toEqual(["h_u1", "h_u2"]);
		expect(second.nextCursor).toBeNull();
	});

	test("a catalogue purge keeps a title that has a review", async () => {
		const { open, write, titles, list } = api();
		const titleId = await open();
		await write(titleId, "u1");
		expect(await titles.purgeAll()).toEqual({ cleared: 1, deleted: 0 });
		expect((await list(titleId)).items).toHaveLength(1);
	});
});
