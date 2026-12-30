/** S08: lists and sharing. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createApp } from "../../apps/server/src/app";
import { createLimiter } from "../../apps/server/src/http/rate-limit";
import { createActivity } from "../../apps/server/src/modules/activity/service";
import { createImports } from "../../apps/server/src/modules/imports/service";
import { createNotifications } from "../../apps/server/src/modules/notifications/service";
import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { createFriends } from "../../apps/server/src/modules/friends/service";
import { createLists } from "../../apps/server/src/modules/lists/service";
import { createReviews } from "../../apps/server/src/modules/reviews/service";
import { createTitles } from "../../apps/server/src/modules/titles/service";
import { createTracking } from "../../apps/server/src/modules/tracking/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";

const origin = "http://localhost:3001";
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

const people = { u1: "user", u2: "user", d1: "demo", d2: "demo" } as const;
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
	for (const n of [1, 2, 3]) {
		await db.execute(
			sql`insert into titles (id, source, media_type, external_id, name, original_name, refreshed_at)
			values (${`t${n}`}, 'fixture', 'movie', ${n}, ${`Title ${n}`}, ${`Title ${n}`}, now())`,
		);
	}
});

const unused = async () => Promise.reject(new Error("unused"));

function api() {
	const log = () => {};
	const catalog = createCatalog({ mode: "fixtures", log });
	const titles = createTitles({ db, source: catalog.details, log });
	const app = createApp({
		account: {} as never,
		version: "it",
		publicOrigin: origin,
		catalog,
		titles,
		tracking: createTracking({ db, titles }),
		reviews: createReviews({ db }),
		lists: createLists({ db }),
		friends: createFriends({ db }),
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
			return id ? { user: { id, name: `Name ${id}`, email: `${id}@x.test` } } : null;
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

	const make = async (user: Person = "u1", name = "Night shifts", titleIds: string[] = []) => {
		const id = (await call("POST", "/lists", user, { name })).body.id as string;
		for (const titleId of titleIds) await call("PUT", `/lists/${id}/items/${titleId}`, user);
		return id;
	};
	const read = async (id: string, user: Person = "u1") =>
		(await call("GET", `/lists/${id}`, user)).body;
	const order = async (id: string, user: Person = "u1") =>
		(await read(id, user)).items.map((item: { titleId: string }) => item.titleId);
	const share = async (id: string, user: Person = "u1") =>
		(await call("POST", `/lists/${id}/share`, user)).body.shareToken as string;

	return { call, make, read, order, share, titles };
}

const count = async (table: "lists" | "list_items") =>
	(await db.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)}`))
		.rows[0]?.n;

describe("S08.1 managing a list", () => {
	test("a list can be created, renamed, filled, reordered, emptied of an item, shared and deleted (D8)", async () => {
		const { call, make, read, order, share } = api();
		const id = await make();
		const renamed = await call("PATCH", `/lists/${id}`, "u1", {
			name: "  Ferry films  ",
			description: "For the crossing.",
		});
		expect(renamed.body).toMatchObject({ name: "Ferry films", description: "For the crossing." });
		for (const t of ["t1", "t2", "t3"]) await call("PUT", `/lists/${id}/items/${t}`);
		expect(await order(id)).toEqual(["t1", "t2", "t3"]);
		const moved = await call("PUT", `/lists/${id}/order`, "u1", { titleIds: ["t3", "t1", "t2"] });
		expect(moved.status).toBe(200);
		expect(await order(id)).toEqual(["t3", "t1", "t2"]);
		await call("DELETE", `/lists/${id}/items/t1`);
		expect(await order(id)).toEqual(["t3", "t2"]);
		// A title added after a removal still goes to the end.
		await call("PUT", `/lists/${id}/items/t1`);
		expect(await order(id)).toEqual(["t3", "t2", "t1"]);
		expect((await read(id)).items[0]).toMatchObject({ name: "Title 3", tmdbId: 3 });

		const all = (await call("GET", "/lists?titleId=t2")).body.items;
		expect(all).toEqual([{ id, name: "Ferry films", count: 3, shared: false, hasTitle: true, posters: expect.any(Array) }]);
		expect(all[0].posters).toHaveLength(3);
		const token = await share(id);
		expect((await call("GET", "/lists")).body.items[0].shared).toBe(true);
		expect((await call("DELETE", `/lists/${id}`)).status).toBe(200);
		expect((await call("GET", `/lists/${id}`)).status).toBe(404);
		expect((await call("GET", `/shared-lists/${token}`, null)).status).toBe(404);
		expect(await count("list_items")).toBe(0);
	});

	test("bad names, unknown fields and unknown titles are refused", async () => {
		const { call, make } = api();
		for (const body of [{ name: "  " }, { name: "x".repeat(81) }, { name: "a", userId: "u2" }]) {
			expect((await call("POST", "/lists", "u1", body)).status).toBe(422);
		}
		expect(await count("lists")).toBe(0);
		const id = await make();
		expect((await call("PATCH", `/lists/${id}`, "u1", {})).status).toBe(422);
		const long = { description: "x".repeat(501) };
		expect((await call("PATCH", `/lists/${id}`, "u1", long)).status).toBe(422);
		expect((await call("PUT", `/lists/${id}/items/nope`)).status).toBe(404);
	});

	test("someone else's list is 404 for every owner route and unchanged", async () => {
		const { call, make, read, share } = api();
		const id = await make("u1", "Mine", ["t1", "t2"]);
		await share(id);
		const before = await read(id);
		const attempts: [string, string, unknown?][] = [
			["GET", ""],
			["PATCH", "", { name: "Theirs" }],
			["DELETE", ""],
			["PUT", "/items/t3"],
			["DELETE", "/items/t1"],
			["PUT", "/order", { titleIds: ["t2", "t1"] }],
			["POST", "/share"],
			["DELETE", "/share"],
		];
		for (const [method, path, body] of attempts) {
			const answer = await call(method, `/lists/${id}${path}`, "u2", body);
			expect({ method, path, status: answer.status }).toEqual({ method, path, status: 404 });
		}
		expect((await call("GET", "/lists", "u2")).body.items).toEqual([]);
		expect(await read(id)).toEqual(before);
	});

	test("a list holds at most 200 titles and a person at most 100 lists", async () => {
		const { call, make } = api();
		const id = await make();
		await db.execute(
			sql`insert into titles (id, source, media_type, external_id, name, original_name, refreshed_at)
			select 'b' || n, 'fixture', 'movie', 1000 + n, 'B', 'B', now() from generate_series(1, 200) n`,
		);
		await db.execute(
			sql`insert into list_items (list_id, title_id, position)
			select ${id}, 'b' || n, n from generate_series(1, 200) n`,
		);
		expect((await call("PUT", `/lists/${id}/items/t1`)).status).toBe(409);
		// Adding one that is already there stays harmless.
		expect((await call("PUT", `/lists/${id}/items/b1`)).status).toBe(200);
		await db.execute(
			sql`insert into lists (id, user_id, name)
			select 'l' || n, 'u1', 'L' from generate_series(1, 99) n`,
		);
		expect((await call("POST", "/lists", "u1", { name: "One more" })).status).toBe(409);
	});

	test("creating and sharing use the publishing limit; turning a link off still works", async () => {
		const { call, make, share } = api();
		const id = await make();
		await share(id);
		for (let i = 0; i < 28; i++) await call("PATCH", `/lists/${id}`, "u1", { name: `n${i}` });
		expect((await call("POST", "/lists", "u1", { name: "no" })).status).toBe(429);
		expect((await call("PUT", `/lists/${id}/items/t1`)).status).toBe(200);
		expect((await call("DELETE", `/lists/${id}/share`)).status).toBe(200);
	});
});

describe("S08.2 shared links", () => {
	test("a visitor opens the link, revoking makes it 404, sharing again gives a new token", async () => {
		const { call, make, share } = api();
		const id = await make("u1", "Ferry films", ["t1"]);
		const first = await share(id);
		// 128 random bits.
		expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/);
		expect(await share(id)).toBe(first);
		const open = await call("GET", `/shared-lists/${first}`, null);
		expect(open.status).toBe(200);
		expect(open.body.items[0]).toMatchObject({ name: "Title 1", tmdbId: 1 });

		expect((await call("DELETE", `/lists/${id}/share`)).body.shareToken).toBeNull();
		expect((await call("GET", `/shared-lists/${first}`, null)).status).toBe(404);
		const second = await share(id);
		expect(second).not.toBe(first);
		expect((await call("GET", `/shared-lists/${second}`, null)).status).toBe(200);
		expect((await call("GET", `/shared-lists/${first}`, null)).status).toBe(404);
		expect((await call("GET", "/shared-lists/nope", null)).status).toBe(404);
	});

	test("a demo account's link opens only in its own session", async () => {
		const { call, make, share } = api();
		const token = await share(await make("d1"), "d1");
		expect((await call("GET", `/shared-lists/${token}`, "d1")).status).toBe(200);
		for (const viewer of [null, "u1", "d2"] as const) {
			expect((await call("GET", `/shared-lists/${token}`, viewer)).status).toBe(404);
		}
	});
});

describe("S08.3 what a shared list says about its owner", () => {
	test("only the handle: no name, email or id", async () => {
		const { call, make, share } = api();
		const token = await share(await make("u1", "Ferry films", ["t1"]));
		const { body } = await call("GET", `/shared-lists/${token}`, null);
		expect(Object.keys(body).sort()).toEqual(["description", "handle", "items", "name"]);
		expect(body.handle).toBe("h_u1");
		expect(JSON.stringify(body)).not.toMatch(/Name u1|x\.test|"u1"|userId/);
	});
});

describe("S08.4 stale order", () => {
	test("an order that does not match the current titles is 409 and changes nothing", async () => {
		const { call, make, order } = api();
		const id = await make("u1", "Night shifts", ["t1", "t2"]);
		await call("PUT", `/lists/${id}/items/t3`);
		for (const titleIds of [["t2", "t1"], ["t1", "t2", "t2"], ["t1", "t2", "nope"], []]) {
			const answer = await call("PUT", `/lists/${id}/order`, "u1", { titleIds });
			expect(answer.status).toBe(409);
			expect(answer.body.error.code).toBe("CONFLICT");
		}
		expect(await order(id)).toEqual(["t1", "t2", "t3"]);
	});
});

describe("S08.5 one item per title", () => {
	test("adding the same title twice, even at once, leaves one item", async () => {
		const { call, make, order } = api();
		const id = await make();
		const answers = await Promise.all(
			Array.from({ length: 10 }, () => call("PUT", `/lists/${id}/items/t1`)),
		);
		expect(answers.map((a) => a.status)).toEqual(Array(10).fill(200));
		await call("PUT", `/lists/${id}/items/t1`);
		expect(await order(id)).toEqual(["t1"]);
	});

	test("a catalogue purge keeps a title that is on a list", async () => {
		const { make, order, titles } = api();
		const id = await make("u1", "Kept", ["t1"]);
		await titles.purgeAll();
		expect(await order(id)).toEqual(["t1"]);
	});
});
