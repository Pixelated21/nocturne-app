/** S09: friends, people search and blocks. */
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
import { createParties } from "../../apps/server/src/modules/parties/service";
import { createProfileService } from "../../apps/server/src/modules/profile/service";
import { createReviews } from "../../apps/server/src/modules/reviews/service";
import { createTitles } from "../../apps/server/src/modules/titles/service";
import { createTracking } from "../../apps/server/src/modules/tracking/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";
import { cookieOf, startStack } from "../support/server";

const origin = "http://localhost:3001";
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

// Mixed case on purpose: the pair order must not depend on the database collation.
const people = {
	amy: "user",
	Bob: "user",
	cal: "user",
	d1: "demo",
	d2: "demo",
	c1: "cast",
} as const;
type Person = keyof typeof people;
const handle = (person: Person) => `h_${person.toLowerCase()}`;

async function addPerson(id: string, kind: string, name: string) {
	await db.execute(
		sql`insert into "user" (id, name, email, email_verified, created_at, updated_at)
		values (${id}, ${`Name ${id}`}, ${`${id}@x.test`}, false, now(), now())`,
	);
	await db.execute(
		sql`insert into user_profile (user_id, kind, handle) values (${id}, ${kind}, ${name})`,
	);
}

beforeEach(async () => {
	await db.execute(sql`delete from "user"`);
	await db.execute(sql`delete from titles`);
	await db.execute(sql`delete from rate_limits`);
	for (const [id, kind] of Object.entries(people)) await addPerson(id, kind, handle(id as Person));
});

function api(now: () => number = Date.now) {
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
		friends: createFriends({ db, now }),
		activity: createActivity({ db }),
		notifications: createNotifications({ db }),
		imports: createImports({ db, match: async () => Promise.reject(new Error("unused")), titles: {} as never, log: () => {} }),
		demo: {} as never,
		parties: createParties({ db }),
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

	const call = async (method: string, path: string, user: string | null = "amy", body?: unknown) => {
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

	const ask = (from: Person, to: Person) =>
		call("POST", "/friends/requests", from, { handle: handle(to) });
	const befriend = async (a: Person, b: Person) => {
		await ask(a, b);
		await call("POST", `/friends/requests/${a}/accept`, b);
	};
	const handles = (rows: { handle: string }[]) => rows.map((row) => row.handle);
	const friendsOf = async (user: Person) => handles((await call("GET", "/friends", user)).body.items);
	const requestsOf = async (user: Person) => {
		const { body } = await call("GET", "/friends/requests", user);
		return { incoming: handles(body.incoming), outgoing: handles(body.outgoing) };
	};
	const search = async (user: Person, q: string) =>
		handles((await call("GET", `/people/search?q=${encodeURIComponent(q)}`, user)).body.items);

	return { app, call, ask, befriend, friendsOf, requestsOf, search };
}

const rows = async () =>
	(
		await db.execute<{ status: string; user_a: string; user_b: string }>(
			sql`select status, user_a, user_b from friendships`,
		)
	).rows;

describe("S09.1 request, accept and unfriend", () => {
	test("after accepting, both see each other; unfriend works from either side", async () => {
		const { call, ask, befriend, friendsOf, requestsOf } = api();
		expect((await ask("amy", "Bob")).body).toMatchObject({ relation: "outgoing" });
		expect(await requestsOf("amy")).toEqual({ incoming: [], outgoing: ["h_bob"] });
		expect(await requestsOf("Bob")).toEqual({ incoming: ["h_amy"], outgoing: [] });
		expect(await friendsOf("amy")).toEqual([]);

		expect((await call("POST", "/friends/requests/amy/accept", "Bob")).status).toBe(200);
		expect(await friendsOf("amy")).toEqual(["h_bob"]);
		expect(await friendsOf("Bob")).toEqual(["h_amy"]);
		expect(await requestsOf("Bob")).toEqual({ incoming: [], outgoing: [] });

		for (const [who, other] of [
			["amy", "Bob"],
			["Bob", "amy"],
		] as const) {
			expect((await call("DELETE", `/friends/${other}`, who)).status).toBe(200);
			expect(await friendsOf("amy")).toEqual([]);
			expect(await friendsOf("Bob")).toEqual([]);
			await befriend("amy", "Bob");
		}
	});

	test("a handle is taken in any case, with or without @, and asking twice is not an error", async () => {
		const { call, requestsOf } = api();
		for (const wanted of ["@H_BOB", "h_bob"]) {
			const answer = await call("POST", "/friends/requests", "amy", { handle: wanted });
			expect(answer.status).toBe(200);
			expect(answer.body.relation).toBe("outgoing");
		}
		expect((await requestsOf("Bob")).incoming).toEqual(["h_amy"]);
		expect((await call("POST", "/friends/requests", "amy", { handle: "h_amy" })).status).toBe(422);
		expect((await call("POST", "/friends/requests", "amy", { handle: "nobody_here" })).status).toBe(404);
		expect((await call("DELETE", "/friends/cal")).status).toBe(404);
	});
});

describe("S09.2 crossing requests", () => {
	test("two people asking each other at the same moment become friends with one row (D5)", async () => {
		const { call, ask, friendsOf } = api();
		for (let round = 0; round < 8; round++) {
			const answers = await Promise.all([ask("amy", "Bob"), ask("Bob", "amy")]);
			expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
			expect(await rows()).toEqual([{ status: "accepted", user_a: "Bob", user_b: "amy" }]);
			expect(await friendsOf("amy")).toEqual(["h_bob"]);
			await call("DELETE", "/friends/Bob", "amy");
			await db.execute(sql`delete from rate_limits`);
		}
	});
});

describe("S09.3 who can accept, and a decline", () => {
	test("the requester cannot accept their own request, and a stranger cannot either", async () => {
		const { call, ask, friendsOf } = api();
		await ask("amy", "Bob");
		expect((await call("POST", "/friends/requests/Bob/accept", "amy")).status).toBe(403);
		expect((await call("POST", "/friends/requests/amy/accept", "cal")).status).toBe(404);
		expect(await friendsOf("amy")).toEqual([]);
		expect((await rows())[0]?.status).toBe("pending");
	});

	test("a declined pair waits 30 days", async () => {
		let at = Date.now();
		const { call, ask, requestsOf } = api(() => at);
		await ask("amy", "Bob");
		expect((await call("DELETE", "/friends/requests/amy", "Bob")).status).toBe(200);
		expect(await requestsOf("amy")).toEqual({ incoming: [], outgoing: [] });
		expect(await requestsOf("Bob")).toEqual({ incoming: [], outgoing: [] });
		// The one who was declined cannot clear the wait by withdrawing or unfriending.
		expect((await call("DELETE", "/friends/requests/Bob", "amy")).status).toBe(404);
		expect((await call("DELETE", "/friends/Bob", "amy")).status).toBe(404);

		at += 29 * day;
		expect((await ask("amy", "Bob")).status).toBe(409);
		expect((await ask("Bob", "amy")).status).toBe(409);
		at += 2 * day;
		expect((await ask("amy", "Bob")).body.relation).toBe("outgoing");
		expect((await requestsOf("Bob")).incoming).toEqual(["h_amy"]);
	});

	test("withdrawing your own request leaves no wait", async () => {
		const { call, ask } = api();
		await ask("amy", "Bob");
		expect((await call("DELETE", "/friends/requests/Bob", "amy")).status).toBe(200);
		expect(await rows()).toEqual([]);
		expect((await ask("amy", "Bob")).status).toBe(200);
	});

	test("20 requests a day, and never more than 50 waiting", async () => {
		const { call, ask } = api();
		for (let n = 0; n < 20; n++) expect((await ask("amy", "Bob")).status).toBe(200);
		expect((await ask("amy", "cal")).status).toBe(429);

		for (let n = 0; n < 50; n++) {
			await addPerson(`z${n}`, "user", `z_${n}`);
			const [a, b] = ["cal", `z${n}`].sort();
			await db.execute(
				sql`insert into friendships (user_a, user_b, requested_by, status) values (${a}, ${b}, 'cal', 'pending')`,
			);
		}
		expect((await call("POST", "/friends/requests", "cal", { handle: "h_bob" })).status).toBe(409);
	});
});

describe("S09 people search and profile", () => {
	test("search finds a handle among more than 20 people and returns no email (D4)", async () => {
		const { call, search } = api();
		for (let n = 0; n < 25; n++) await addPerson(`m${n}`, "user", `many_${String(n).padStart(2, "0")}`);
		await addPerson("late", "user", "zed_late");
		expect(await search("amy", "zed")).toEqual(["zed_late"]);
		expect(await search("amy", "@ZED_L")).toEqual(["zed_late"]);
		expect(await search("amy", "many_")).toHaveLength(10);
		// `_` is a letter in a handle, not a wildcard, and only the start matches.
		expect(await search("amy", "z_d")).toEqual([]);
		expect(await search("amy", "d_late")).toEqual([]);
		expect(await search("amy", "h_amy")).toEqual([]);
		expect((await call("GET", "/people/search?q=ze")).status).toBe(422);
		expect(JSON.stringify((await call("GET", "/people/search?q=zed")).body)).not.toContain("@");
	});

	test("30 searches a minute", async () => {
		const { call } = api();
		for (let n = 0; n < 30; n++) expect((await call("GET", "/people/search?q=h_b")).status).toBe(200);
		expect((await call("GET", "/people/search?q=h_b")).status).toBe(429);
	});

	test("the library summary is for accepted friends, and not when activity is private", async () => {
		const { call, ask } = api();
		await db.execute(
			sql`insert into titles (id, source, media_type, external_id, name, original_name, refreshed_at)
			values ('t1', 'fixture', 'movie', 1, 'One', 'One', now())`,
		);
		await db.execute(sql`insert into user_titles (user_id, title_id, status) values ('Bob', 't1', 'completed')`);
		const card = async () => (await call("GET", "/people/h_bob", "amy")).body;

		expect(await card()).toEqual({ id: "Bob", handle: "h_bob", relation: "none", library: null });
		await ask("amy", "Bob");
		expect(await card()).toMatchObject({ relation: "outgoing", library: null });
		expect((await call("GET", "/people/h_amy", "Bob")).body.relation).toBe("incoming");
		await call("POST", "/friends/requests/amy/accept", "Bob");
		expect(await card()).toMatchObject({ relation: "friends", library: { all: 1, completed: 1, want: 0 } });
		await db.execute(sql`update user_profile set activity_visibility = 'private' where user_id = 'Bob'`);
		expect(await card()).toMatchObject({ relation: "friends", library: null });
		expect((await call("GET", "/people/h_amy", "amy")).body).toMatchObject({ relation: "self", library: null });
		expect((await call("GET", "/people/nobody_here", "amy")).status).toBe(404);
	});
});

describe("S09.5 block", () => {
	test("removes the friendship, hides both from search, prevents requests and stays silent", async () => {
		const { call, ask, befriend, friendsOf, requestsOf, search } = api();
		await befriend("amy", "Bob");
		expect((await call("PUT", "/blocks/Bob", "amy")).status).toBe(200);
		expect((await call("PUT", "/blocks/Bob", "amy")).status).toBe(200);

		expect(await friendsOf("amy")).toEqual([]);
		expect(await friendsOf("Bob")).toEqual([]);
		expect(await search("amy", "h_bob")).toEqual([]);
		expect(await search("Bob", "h_amy")).toEqual([]);

		// To the blocked person the blocker is just not there, like a handle nobody has.
		const answer = await ask("Bob", "amy");
		const nobody = await call("POST", "/friends/requests", "Bob", { handle: "nobody_here" });
		expect(answer).toEqual(nobody);
		expect((await call("GET", "/people/h_amy", "Bob")).status).toBe(404);
		expect((await call("GET", "/friends", "Bob")).body).toEqual({ items: [], blocked: [] });

		expect((await ask("amy", "Bob")).status).toBe(409);
		expect((await call("GET", "/friends", "amy")).body.blocked).toEqual([{ id: "Bob", handle: "h_bob" }]);
		expect((await call("GET", "/people/h_bob", "amy")).body).toMatchObject({ relation: "blocked", library: null });
		expect(await requestsOf("amy")).toEqual({ incoming: [], outgoing: [] });

		expect((await call("DELETE", "/blocks/Bob", "amy")).status).toBe(200);
		expect((await call("GET", "/friends", "amy")).body.blocked).toEqual([]);
		expect(await friendsOf("amy")).toEqual([]);
		expect((await ask("Bob", "amy")).status).toBe(200);
	});

	test("unblocking someone else's block does nothing, and blocking is not a way past a decline", async () => {
		const { call, ask, search } = api();
		await ask("amy", "Bob");
		await call("DELETE", "/friends/requests/amy", "Bob");
		await call("PUT", "/blocks/Bob", "amy");
		await call("DELETE", "/blocks/amy", "Bob");
		expect(await search("Bob", "h_amy")).toEqual([]);
		await call("DELETE", "/blocks/Bob", "amy");
		expect((await ask("amy", "Bob")).status).toBe(409);
		expect((await call("PUT", "/blocks/amy", "amy")).status).toBe(422);
		expect((await call("PUT", "/blocks/missing", "amy")).status).toBe(404);
	});

	test("a block racing a request leaves no friendship or request behind", async () => {
		const { call, ask } = api();
		for (let round = 0; round < 8; round++) {
			await ask("amy", "Bob");
			await Promise.all([ask("Bob", "amy"), call("PUT", "/blocks/Bob", "amy")]);
			expect(await rows()).toEqual([]);
			await call("DELETE", "/blocks/Bob", "amy");
			await db.execute(sql`delete from rate_limits`);
		}
	});
});

describe("S09.6 realms", () => {
	test("a real user and a demo user cannot find or request each other", async () => {
		const { call, search } = api();
		for (const [from, to] of [
			["amy", "d1"],
			["amy", "c1"],
			["d1", "amy"],
			// One sandbox is not visible to another: demo friends are the cast only.
			["d1", "d2"],
		] as const) {
			expect(await search(from, handle(to))).toEqual([]);
			expect((await call("POST", "/friends/requests", from, { handle: handle(to) })).status).toBe(404);
			expect((await call("GET", `/people/${handle(to)}`, from)).status).toBe(404);
			expect((await call("PUT", `/blocks/${to}`, from)).status).toBe(404);
		}
		expect(await rows()).toEqual([]);
		expect(await search("d1", "h_c1")).toEqual(["h_c1"]);
		expect((await call("POST", "/friends/requests", "d1", { handle: "h_c1" })).status).toBe(200);
	});
});

describe("S09.4 no other person's email in any response", () => {
	test("every endpoint's output carries only the caller's own email", async () => {
		const stack = await startStack();
		try {
			let address = 0;
			const signUp = async (name: string) => {
				const ip = { "x-real-ip": `198.51.107.${++address}` };
				const email = `scan-${name}@example.test`;
				const response = await stack.call("/api/auth/sign-up/email", {
					body: { email, password: "correct-horse-battery", name: email },
					headers: ip,
				});
				expect(response.status).toBe(200);
				const headers = { cookie: cookieOf(response), ...ip };
				await stack.call("/api/me/profile", { method: "PATCH", headers, body: { handle: `scan_${name}` } });
				const me = (await (await stack.call("/api/me", { headers })).json()) as { user: { id: string } };
				return { email, id: me.user.id, headers };
			};
			const one = await signUp("one");
			const two = await signUp("two");
			const three = await signUp("three");

			const get = async (who: typeof one, path: string, method = "GET", body?: unknown) => {
				const response = await stack.call(path, { method, body, headers: who.headers });
				const text = await response.text();
				for (const other of [one, two, three]) {
					if (other !== who) expect(`${method} ${path} ${text}`).not.toContain(other.email);
				}
				expect(response.status, `${method} ${path}`).toBeLessThan(500);
				return { status: response.status, body: text ? JSON.parse(text) : null };
			};

			// Something of one's for two to look at.
			const titleId = (await get(one, "/api/catalog/titles/movie/900000101")).body.id as string;
			await get(one, `/api/tracking/${titleId}`, "PUT", { status: "completed", rating: 8 });
			await get(one, `/api/titles/${titleId}/review`, "PUT", { body: "Good.", containsSpoilers: false });
			const list = (await get(one, "/api/lists", "POST", { name: "Mine" })).body.id as string;
			const token = (await get(one, `/api/lists/${list}/share`, "POST")).body.shareToken as string;

			const party = (
				await get(one, "/api/parties", "POST", { name: "Mine", visibility: "public", maxSize: 4 })
			).body.id as string;

			/** Every route the app has; a new one fails here until it is scanned. */
			const scan: Record<string, [path: string, body?: unknown]> = {
				"GET /api/health": ["/api/health"],
				"POST /api/demo": ["/api/demo", {}],
				"GET /api/activity": ["/api/activity?scope=friends"],
				"POST /api/imports": ["/api/imports", {}],
				"GET /api/imports/:id": ["/api/imports/nope"],
				"GET /api/imports/:id/items": ["/api/imports/nope/items"],
				"GET /api/imports": ["/api/imports"],
				"PATCH /api/imports/:id/items/:rowNo": ["/api/imports/nope/items/1", { skip: true }],
				"POST /api/imports/:id/apply": ["/api/imports/nope/apply", { onConflict: "keep" }],
				"POST /api/imports/:id/cancel": ["/api/imports/nope/cancel"],
				"GET /api/notifications": ["/api/notifications"],
				"POST /api/notifications/read": ["/api/notifications/read", { all: true }],
				"GET /api/ready": ["/api/ready"],
				"GET /api/me": ["/api/me"],
				"PATCH /api/me/profile": ["/api/me/profile", { region: "JM" }],
				"GET /api/me/handle-available": ["/api/me/handle-available?h=scan_one"],
				"GET /api/catalog/trending": ["/api/catalog/trending"],
				"GET /api/catalog/browse": ["/api/catalog/browse?type=movie"],
				"GET /api/catalog/search": ["/api/catalog/search?q=the"],
				"GET /api/catalog/titles/:type/:tmdbId": ["/api/catalog/titles/movie/900000101"],
				"GET /api/catalog/titles/:type/:tmdbId/seasons/:season": [
					"/api/catalog/titles/tv/900000219/seasons/1",
				],
				"GET /api/catalog/titles/:type/:tmdbId/providers": [
					"/api/catalog/titles/movie/900000101/providers",
				],
				"GET /api/tracking/:titleId": [`/api/tracking/${titleId}`],
				"PUT /api/tracking/:titleId": [`/api/tracking/${titleId}`, { status: "want" }],
				"PUT /api/tracking/:titleId/episodes": [
					`/api/tracking/${titleId}/episodes`,
					{ season: 1, episode: 1, watched: true },
				],
				"DELETE /api/tracking/:titleId": [`/api/tracking/${titleId}`],
				"GET /api/me/sessions": ["/api/me/sessions"],
				"DELETE /api/me/sessions": ["/api/me/sessions"],
				"DELETE /api/me/sessions/:id": ["/api/me/sessions/anything"],
				"DELETE /api/me": ["/api/me", { password: "wrong-password-x" }],
				"GET /api/library": ["/api/library"],
				"GET /api/library/counts": ["/api/library/counts"],
				"GET /api/library/continue": ["/api/library/continue"],
				"GET /api/titles/:titleId/reviews": [`/api/titles/${titleId}/reviews`],
				"PUT /api/titles/:titleId/review": [
					`/api/titles/${titleId}/review`,
					{ body: "Fine.", containsSpoilers: false },
				],
				"DELETE /api/titles/:titleId/review": [`/api/titles/${titleId}/review`],
				"GET /api/lists": ["/api/lists"],
				"POST /api/lists": ["/api/lists", { name: "Theirs" }],
				"GET /api/lists/:id": [`/api/lists/${list}`],
				"PATCH /api/lists/:id": [`/api/lists/${list}`, { name: "Taken" }],
				"DELETE /api/lists/:id": [`/api/lists/${list}`],
				"PUT /api/lists/:id/items/:titleId": [`/api/lists/${list}/items/${titleId}`],
				"DELETE /api/lists/:id/items/:titleId": [`/api/lists/${list}/items/${titleId}`],
				"PUT /api/lists/:id/order": [`/api/lists/${list}/order`, { titleIds: [] }],
				"POST /api/lists/:id/share": [`/api/lists/${list}/share`],
				"DELETE /api/lists/:id/share": [`/api/lists/${list}/share`],
				"GET /api/shared-lists/:token": [`/api/shared-lists/${token}`],
				"GET /api/people/search": ["/api/people/search?q=scan"],
				"GET /api/people/:handle": ["/api/people/scan_one"],
				"GET /api/friends": ["/api/friends"],
				"GET /api/friends/requests": ["/api/friends/requests"],
				"POST /api/friends/requests": ["/api/friends/requests", { handle: "scan_one" }],
				"POST /api/friends/requests/:userId/accept": [`/api/friends/requests/${one.id}/accept`],
				"DELETE /api/friends/requests/:userId": [`/api/friends/requests/${one.id}`],
				"DELETE /api/friends/:userId": [`/api/friends/${one.id}`],
				"PUT /api/blocks/:userId": [`/api/blocks/${one.id}`],
				"DELETE /api/blocks/:userId": [`/api/blocks/${one.id}`],
				"GET /api/parties": ["/api/parties"],
				"POST /api/parties": ["/api/parties", { name: "Theirs", visibility: "public", maxSize: 4 }],
				"POST /api/parties/join": ["/api/parties/join", { partyId: party }],
				"GET /api/parties/:id": [`/api/parties/${party}`],
				"PATCH /api/parties/:id": [`/api/parties/${party}`, { name: "Taken" }],
				"POST /api/parties/:id/start": [`/api/parties/${party}/start`],
				"POST /api/parties/:id/end": [`/api/parties/${party}/end`],
				"POST /api/parties/:id/rotate-code": [`/api/parties/${party}/rotate-code`],
				"POST /api/parties/:id/leave": [`/api/parties/${party}/leave`],
				"POST /api/parties/:id/members/:userId/remove": [`/api/parties/${party}/members/${one.id}/remove`],
				"POST /api/parties/:id/invites": [`/api/parties/${party}/invites`, { userId: one.id }],
				"POST /api/parties/:id/members/:userId/mute": [`/api/parties/${party}/members/${one.id}/mute`, { muted: true }],
				"POST /api/parties/:id/ice": [`/api/parties/${party}/ice`],
			};
			const inventory = api()
				// The socket is not called through `app.handle`: party-room.test.ts scans its frames.
				.app.routes.filter((route) => route.path !== "/api/auth/*" && route.method !== "WS")
				.map((route) => `${route.method} ${route.path}`);
			expect(Object.keys(scan).sort()).toEqual(inventory.sort());

			// A request waiting each way round, so the friend endpoints have people in them.
			await get(one, "/api/friends/requests", "POST", { handle: "scan_two" });
			await get(three, "/api/friends/requests", "POST", { handle: "scan_two" });
			// Looks first, then the changes in an order that leaves each something to act on.
			const changes = [
				"POST /api/friends/requests/:userId/accept",
				"GET /api/friends",
				"GET /api/people/:handle",
				"DELETE /api/friends/:userId",
				"POST /api/friends/requests",
				"DELETE /api/friends/requests/:userId",
				"PUT /api/blocks/:userId",
				"GET /api/friends",
				"DELETE /api/blocks/:userId",
			];
			await get(two, "/api/parties/join", "POST", { partyId: party });
			await get(two, `/api/parties/${party}`);
			const looks = Object.keys(scan).filter((key) => key.startsWith("GET "));
			const writes = Object.keys(scan).filter((key) => !key.startsWith("GET ") && !changes.includes(key));
			for (const key of [...looks, ...changes, ...writes]) {
				const [path, body] = scan[key] as [string, unknown?];
				const answer = await get(two, path, key.split(" ")[0], body);
				if (key.includes("/friends") || key.includes("/people") || key.includes("/blocks")) {
					expect(answer.status, key).toBe(200);
				}
			}
			for (const path of ["/api/auth/get-session", "/api/me/sessions"]) {
				expect((await get(two, path)).status).toBe(200);
			}
		} finally {
			await stack.stop();
		}
	}, 60_000);
});
