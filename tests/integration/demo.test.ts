/** S14: the demo sandbox (ARCHITECTURE.md section 8). */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { createDemo, demoLifeMs } from "../../apps/server/src/modules/demo/service";
import { sampleLetterboxd } from "../../apps/server/src/modules/imports/sample";
import { createTitles } from "../../apps/server/src/modules/titles/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { fakeKeys, startFakeTmdb } from "../support/fake-tmdb";
import { cookieOf, startStack } from "../support/server";

let stack: Awaited<ReturnType<typeof startStack>>;
let db: Db;

beforeAll(async () => {
	stack = await startStack();
	db = createDb(stack.database.url);
});
afterAll(async () => {
	await db.$client.end();
	await stack.stop();
});

let address = 0;
const ip = () => ({ "x-real-ip": `198.51.120.${++address}` });

type Visitor = {
	id: string;
	handle: string;
	email: string;
	headers: Record<string, string>;
};

async function read(response: Response) {
	const text = await response.text();
	// biome-ignore lint/suspicious/noExplicitAny: test reads many shapes
	return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
}

const call = async (who: Visitor | null, path: string, method = "GET", body?: unknown) =>
	read(await stack.call(path, { method, body, headers: who?.headers ?? ip() }));

async function who(headers: Record<string, string>): Promise<Visitor> {
	const me = (await (await stack.call("/api/me", { headers })).json()) as {
		user: { id: string; email: string };
		profile: { handle: string };
	};
	return { id: me.user.id, email: me.user.email, handle: me.profile.handle, headers };
}

async function enter() {
	const from = ip();
	const response = await stack.call("/api/demo", { body: {}, headers: from });
	expect(response.status).toBe(200);
	return who({ cookie: cookieOf(response), ...from });
}

async function signUp(name: string) {
	const from = ip();
	const response = await stack.call("/api/auth/sign-up/email", {
		body: { email: `${name}@example.test`, password: "correct-horse-battery", name },
		headers: from,
	});
	expect(response.status).toBe(200);
	const headers = { cookie: cookieOf(response), ...from };
	await stack.call("/api/me/profile", { method: "PATCH", headers, body: { handle: name } });
	return who(headers);
}

const count = async (query: ReturnType<typeof sql>) => Number((await db.execute<{ n: string }>(query)).rows[0]?.n);

describe("S14.1 one click to a populated account", () => {
	test("a demo starts with no form and has a library, progress, ratings, lists, friends and news", async () => {
		const started = performance.now();
		const demo = await enter();
		expect((await call(demo, "/api/catalog/trending?type=movie")).body.items.length).toBeGreaterThan(0);
		const continuing = (await call(demo, "/api/library/continue")).body.items;
		expect(performance.now() - started).toBeLessThan(3000);
		// Every series being watched, up to the eight the film strip holds.
		expect(continuing.length).toBe(6);
		expect(continuing[0].next.runtime).toBe(24);

		const me = (await call(demo, "/api/me")).body;
		expect(me.profile.kind).toBe("demo");
		expect(me.profile.onboardedAt).not.toBeNull();
		expect(me.unread).toBeGreaterThan(0);
		const counts = (await call(demo, "/api/library/counts")).body;
		expect(counts.all).toBe(40);
		for (const status of ["want", "watching", "completed", "on_hold", "dropped"]) {
			expect(counts[status], status).toBeGreaterThan(0);
		}
		expect((await call(demo, "/api/library?sort=rating")).body.items[0].rating).toBeGreaterThan(0);
		expect((await call(demo, "/api/lists")).body.items.length).toBe(3);
		expect((await call(demo, "/api/friends")).body.items.length).toBe(4);
		expect((await call(demo, "/api/friends/requests")).body.incoming.length).toBe(1);
		expect((await call(demo, "/api/activity?scope=friends")).body.items.length).toBeGreaterThan(3);
		expect((await call(demo, "/api/activity?scope=me")).body.items.length).toBeGreaterThan(0);
	});

	test("clicking again reuses the sandbox; a signed-in real user is asked first", async () => {
		const demo = await enter();
		const again = await stack.call("/api/demo", { body: {}, headers: demo.headers });
		expect(await again.json()).toEqual({ created: false });
		expect(again.headers.getSetCookie()).toEqual([]);

		const real = await signUp("asked_first");
		expect((await call(real, "/api/demo", "POST", {})).status).toBe(409);
		const switched = await stack.call("/api/demo", { body: { switch: true }, headers: real.headers });
		expect(switched.status).toBe(200);
		expect((await who({ ...real.headers, cookie: cookieOf(switched) })).id).not.toBe(real.id);
	});

	test("the sixth demo in an hour from one address is refused", async () => {
		const from = ip();
		const answers: number[] = [];
		for (let i = 0; i < 6; i++) answers.push((await stack.call("/api/demo", { body: {}, headers: from })).status);
		expect(answers).toEqual([200, 200, 200, 200, 200, 429]);
	});

	test("the sample file imports, and a real account cannot ask for it", async () => {
		const demo = await enter();
		const created = await call(demo, "/api/imports", "POST", { sample: true });
		expect(created.status).toBe(200);
		let job = created.body;
		for (let i = 0; i < 100 && job.status !== "review"; i++) {
			await Bun.sleep(100);
			job = (await call(demo, `/api/imports/${job.id}`)).body;
		}
		expect(job.counts).toMatchObject({ total: 4, matched: 3, unmatched: 1 });
		const applied = await call(demo, `/api/imports/${job.id}/apply`, "POST", { onConflict: "keep" });
		expect(applied.body.counts).toMatchObject({ added: 3 });

		const real = await signUp("no_samples");
		expect((await call(real, "/api/imports", "POST", { sample: true })).status).toBe(422);
		expect((await call(demo, "/api/imports", "POST", { sample: true, file: "x" })).status).toBe(422);
		const broken = await fetch(`${stack.url}/api/imports`, {
			method: "POST",
			headers: { ...demo.headers, origin: "http://localhost:3001", "content-type": "application/json" },
			body: "{not json",
		});
		expect(broken.status).toBe(422);
	}, 30_000);
});

describe("S14.2 every visitor has their own sandbox", () => {
	test("changes by one demo are invisible to the other", async () => {
		const one = await enter();
		const two = await enter();
		expect(one.id).not.toBe(two.id);
		const before = (await call(two, "/api/library/counts")).body;

		const item = (await call(one, "/api/library?status=want")).body.items[0];
		await call(one, `/api/tracking/${item.titleId}`, "DELETE");
		await call(one, "/api/lists", "POST", { name: "Only mine" });
		await call(one, `/api/titles/${item.titleId}/review`, "PUT", { body: "Only mine.", containsSpoilers: false });
		const asker = (await call(one, "/api/friends/requests")).body.incoming[0];
		await call(one, `/api/blocks/${asker.id}`, "PUT");

		expect((await call(two, "/api/library/counts")).body).toEqual(before);
		expect((await call(two, "/api/lists")).body.items.length).toBe(3);
		expect((await call(two, "/api/friends/requests")).body.incoming.length).toBe(1);
		expect(JSON.stringify((await call(two, `/api/titles/${item.titleId}/reviews`)).body)).not.toContain("Only mine.");
	});

	test("a demo's shared list opens only in its own session", async () => {
		const one = await enter();
		const two = await enter();
		const list = (await call(one, "/api/lists")).body.items[0];
		const token = (await call(one, `/api/lists/${list.id}/share`, "POST")).body.shareToken;
		expect((await call(one, `/api/shared-lists/${token}`)).status).toBe(200);
		expect((await call(two, `/api/shared-lists/${token}`)).status).toBe(404);
		expect((await call(null, `/api/shared-lists/${token}`)).status).toBe(404);
	});

	test("a real reader never sees what the cast or a demo wrote", async () => {
		const demo = await enter();
		const real = await signUp("plain_reader");
		const titles = (await call(demo, "/api/library?status=completed&limit=50")).body.items;
		let cast = 0;
		for (const { titleId } of titles) {
			cast += (await call(demo, `/api/titles/${titleId}/reviews`)).body.items.length;
			expect((await call(real, `/api/titles/${titleId}/reviews`)).body.items).toEqual([]);
			expect((await call(null, `/api/titles/${titleId}/reviews`)).body.items).toEqual([]);
		}
		expect(cast).toBeGreaterThan(0);
	});
});

describe("S14.3 a demo cannot touch credentials", () => {
	test("password, handle, delete, upload and credential routes are refused on the server", async () => {
		const demo = await enter();
		const refused: [string, string, unknown?][] = [
			["POST", "/api/auth/change-password", { currentPassword: "x".repeat(10), newPassword: "y".repeat(10) }],
			["POST", "/api/auth/change-password/", {}],
			["POST", "/api/auth/verify-password", { password: "x".repeat(10) }],
			["POST", "/api/auth/set-password", { newPassword: "y".repeat(10) }],
			["GET", "/api/auth/list-accounts"],
			["POST", "/api/auth/link-social", { provider: "github" }],
			["POST", "/api/auth/unlink-account", { providerId: "credential" }],
			["PATCH", "/api/me/profile", { handle: "taken_over" }],
		];
		for (const [method, path, body] of refused) {
			const answer = await call(demo, path, method, body);
			expect([path, answer.status, answer.body?.error?.code]).toEqual([path, 403, "DEMO_RESTRICTED"]);
		}
		// Switched off for everyone.
		for (const path of [
			"/api/auth/delete-user",
			"/api/auth/change-email",
			"/api/auth/update-user",
			"/api/auth/revoke-sessions",
			"/api/auth/revoke-other-sessions",
			"/api/auth/update-session",
		]) {
			expect((await call(demo, path, "POST", {})).status).toBe(404);
		}
		const form = new FormData();
		form.set("source", "letterboxd");
		form.set("file", new File([sampleLetterboxd], "watched.csv"));
		const upload = await read(
			await fetch(`${stack.url}/api/imports`, {
				method: "POST",
				headers: { ...demo.headers, origin: "http://localhost:3001" },
				body: form,
			}),
		);
		expect([upload.status, upload.body.error.code]).toEqual([403, "DEMO_RESTRICTED"]);
		expect(await count(sql`select count(*) as n from account where user_id = ${demo.id}`)).toBe(0);
		expect((await call(demo, "/api/me")).body.profile.handle).toBe(demo.handle);
		expect((await call(demo, "/api/auth/get-session")).body.user.id).toBe(demo.id);
		expect((await call(demo, "/api/auth/sign-out", "POST", {})).status).toBe(200);
	});

	test("nobody can sign up with a reserved address or take a cast handle", async () => {
		const squat = await call(null, "/api/auth/sign-up/email", "POST", {
			email: "mara_ellis@cast.invalid",
			password: "correct-horse-battery",
			name: "Squatter",
		});
		expect(squat.status).toBe(422);
		expect(await count(sql`select count(*) as n from "user" where email = 'mara_ellis@cast.invalid' and id not like 'cast-%'`)).toBe(0);
		const real = await signUp("handle_hunter");
		expect((await call(real, "/api/me/profile", "PATCH", { handle: "mara_ellis" })).status).toBe(422);
		expect((await call(real, "/api/me/handle-available?h=sam_okafor")).body.available).toBe(false);
	});
});

describe("S14.4 a demo cannot reach a real user", () => {
	test("every route that takes a person, party, invite or share token answers as if it did not exist", async () => {
		const real = await signUp("real_target");
		const list = (await call(real, "/api/lists", "POST", { name: "Public" })).body.id;
		const token = (await call(real, `/api/lists/${list}/share`, "POST")).body.shareToken;
		const demo = await enter();
		// Something a real user has waiting, which the demo must not be able to act on.
		const other = await signUp("real_asker");
		await call(other, "/api/friends/requests", "POST", { handle: real.handle });

		const party = (await call(real, "/api/parties", "POST", { name: "Real", visibility: "public", maxSize: 4 }))
			.body.id as string;
		const code = (await call(real, `/api/parties/${party}`)).body.joinCode as string;

		type Probe = (target: { id: string; handle: string; token: string; party: string; code: string }) => [string, unknown?];
		/** Every route that names a person, a party or a token. */
		const table: Record<string, Probe> = {
			"GET /api/people/:handle": (x) => [`/api/people/${x.handle}`],
			"POST /api/friends/requests": (x) => ["/api/friends/requests", { handle: x.handle }],
			"POST /api/friends/requests/:userId/accept": (x) => [`/api/friends/requests/${x.id}/accept`],
			"DELETE /api/friends/requests/:userId": (x) => [`/api/friends/requests/${x.id}`],
			"DELETE /api/friends/:userId": (x) => [`/api/friends/${x.id}`],
			"PUT /api/blocks/:userId": (x) => [`/api/blocks/${x.id}`],
			"DELETE /api/blocks/:userId": (x) => [`/api/blocks/${x.id}`],
			"GET /api/shared-lists/:token": (x) => [`/api/shared-lists/${x.token}`],
			"POST /api/parties/join": (x) => ["/api/parties/join", { partyId: x.party }],
			"GET /api/parties/:id": (x) => [`/api/parties/${x.party}`],
			"PATCH /api/parties/:id": (x) => [`/api/parties/${x.party}`, { locked: true }],
			"POST /api/parties/:id/start": (x) => [`/api/parties/${x.party}/start`],
			"POST /api/parties/:id/end": (x) => [`/api/parties/${x.party}/end`],
			"POST /api/parties/:id/rotate-code": (x) => [`/api/parties/${x.party}/rotate-code`],
			"POST /api/parties/:id/leave": (x) => [`/api/parties/${x.party}/leave`],
			"POST /api/parties/:id/members/:userId/remove": (x) => [`/api/parties/${x.party}/members/${x.id}/remove`],
			"POST /api/parties/:id/invites": (x) => [`/api/parties/${x.party}/invites`, { userId: x.id }],
			"POST /api/parties/:id/members/:userId/mute": (x) => [`/api/parties/${x.party}/members/${x.id}/mute`, { muted: true }],
			"POST /api/parties/:id/ice": (x) => [`/api/parties/${x.party}/ice`],
		};
		const { createApp } = await import("../../apps/server/src/app");
		const routes = createApp(new Proxy({ publicOrigin: "x" }, { get: (t, k) => Reflect.get(t, k) ?? {} }) as never)
			.routes.filter((route) => /:(userId|handle|token|partyId|code)\b|parties|invites|friends\/requests$/.test(route.path))
			// Listing and creating name nobody; parties.test.ts holds their realm rule.
			// The socket upgrade is probed on a real server: party-room.test.ts, S14.4.
			.filter((route) => route.method !== "WS")
			.filter((route) => !["GET /api/friends/requests", "GET /api/parties", "POST /api/parties"].includes(`${route.method} ${route.path}`))
			.map((route) => `${route.method} ${route.path}`);
		expect(routes.sort()).toEqual(Object.keys(table).sort());

		const nobody = { id: "no-such-user", handle: "no_such_user", token: "no-such-token", party: "no-such-party", code: "AAAAAAAA" };
		for (const target of [
			{ id: real.id, handle: real.handle, token, party, code },
			{ id: other.id, handle: other.handle, token, party, code },
		]) {
			for (const [route, probe] of Object.entries(table)) {
				const method = route.split(" ")[0];
				const [path, body] = probe(target);
				const [missingPath, missingBody] = probe(nobody);
				const got = await call(demo, path, method, body);
				const missing = await call(demo, missingPath, method, missingBody);
				expect([route, got.status, got.body]).toEqual([route, missing.status, missing.body]);
				// Unblocking someone never blocked says so, whoever is named.
				if (route !== "DELETE /api/blocks/:userId") expect([route, got.status]).toEqual([route, 404]);
			}
		}
		expect((await call(demo, "/api/parties/join", "POST", { code })).status).toBe(404);
		expect((await call(demo, "/api/parties")).body.items).toEqual([]);
		expect((await call(demo, `/api/people/search?q=real`)).body.items).toEqual([]);
		expect((await call(real, `/api/people/search?q=${demo.handle}`)).body.items).toEqual([]);
		expect((await call(real, `/api/people/search?q=mara`)).body.items).toEqual([]);
		for (const table of ["friendships", "blocks"]) {
			const [a, b] = table === "blocks" ? ["blocker_id", "blocked_id"] : ["user_a", "user_b"];
			expect(
				await count(
					sql`select count(*) as n from ${sql.identifier(table)} where ${demo.id} in (${sql.identifier(a as string)}, ${sql.identifier(b as string)})
					and (${real.id} in (${sql.identifier(a as string)}, ${sql.identifier(b as string)}) or ${other.id} in (${sql.identifier(a as string)}, ${sql.identifier(b as string)}))`,
				),
			).toBe(0);
		}
	}, 30_000);
});

describe("S14.5 the cast answers", () => {
	test("accepting the seeded request works, and a request to a cast member is accepted at once", async () => {
		const demo = await enter();
		const asker = (await call(demo, "/api/friends/requests")).body.incoming[0];
		expect((await call(demo, `/api/friends/requests/${asker.id}/accept`, "POST")).status).toBe(200);

		const found = (await call(demo, "/api/people/search?q=sam_")).body.items[0];
		expect(found.relation).toBe("none");
		const asked = await call(demo, "/api/friends/requests", "POST", { handle: found.handle });
		expect(asked.body.relation).toBe("friends");
		expect((await call(demo, "/api/friends")).body.items.length).toBe(6);
		expect((await call(demo, "/api/notifications")).body.items[0]).toMatchObject({
			type: "friend_accept",
			handle: found.handle,
		});
	});

	test("a cast member who was declined or unfriended can be asked again", async () => {
		const demo = await enter();
		const asker = (await call(demo, "/api/friends/requests")).body.incoming[0];
		await call(demo, `/api/friends/requests/${asker.id}`, "DELETE");
		const asked = await call(demo, "/api/friends/requests", "POST", { handle: asker.handle });
		expect(asked.body.relation).toBe("friends");
	});
});

describe("S14.6 expiry and the cap", () => {
	const service = (now: () => number, cap?: number) => {
		const log = () => {};
		const catalog = createCatalog({ mode: "fixtures", log });
		const titles = createTitles({ db, source: catalog.details, log });
		return createDemo({ db, titles, now, cap, startSession: async () => [] });
	};

	test("after 24 hours the sandbox and all its rows are gone", async () => {
		const demo = await enter();
		await call(demo, "/api/imports", "POST", { sample: true });
		const keys = (
			await db.execute<{ table: string; column: string }>(sql`
				select c.conrelid::regclass::text as table, a.attname as column from pg_constraint c
				join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
				where c.contype = 'f' and c.confrelid = '"user"'::regclass`)
		).rows;
		const left = async () => {
			let n = await count(sql`select count(*) as n from "user" where id = ${demo.id}`);
			for (const key of keys) {
				n += await count(
					sql`select count(*) as n from ${sql.raw(key.table)} where ${sql.identifier(key.column)} = ${demo.id}`,
				);
			}
			return n;
		};
		const real = await signUp("outlives_demo");
		await service(() => Date.now() + demoLifeMs - 60_000).retain();
		expect(await left()).toBeGreaterThan(50);
		await service(() => Date.now() + demoLifeMs + 60_000).retain();
		expect(await left()).toBe(0);
		expect((await call(demo, "/api/me")).status).toBe(401);
		expect((await call(real, "/api/me")).status).toBe(200);
		expect(await count(sql`select count(*) as n from user_profile where kind = 'cast'`)).toBe(6);
	}, 30_000);

	test("at the cap the visitor is told, and racing visitors cannot pass it", async () => {
		await service(() => Date.now() + demoLifeMs + 60_000).retain();
		const capped = service(Date.now, 3);
		const results = await Promise.allSettled(Array.from({ length: 6 }, () => capped.create()));
		expect(results.filter((r) => r.status === "fulfilled").length).toBe(3);
		const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
		expect(refused.reason.message).toBe("The demo is busy right now. Browse the catalogue, or sign up.");
		// An expired sandbox frees its place before the cleanup job runs.
		await service(() => Date.now() + demoLifeMs + 60_000, 3).create();
	}, 30_000);
});

describe("S14.7 both catalogue modes", () => {
	test("in live mode the sandbox is built from TMDB titles", async () => {
		const tmdb = startFakeTmdb();
		tmdb.state.behave = (_request, { path }) => {
			const found = /^\/(movie|tv)\/(\d+)$/.exec(path);
			if (!found) return undefined;
			const [, type, id] = found;
			const name = `Title ${id}`;
			return Response.json({
				id: Number(id),
				...(type === "movie"
					? { title: name, original_title: name, release_date: "2020-01-01", runtime: 100 }
					: {
							name,
							original_name: name,
							first_air_date: "2020-01-01",
							number_of_seasons: 1,
							number_of_episodes: 10,
							seasons: [{ season_number: 1, name: "Season 1", episode_count: 10, air_date: "2020-01-01" }],
						}),
				original_language: "en",
				overview: "",
				poster_path: null,
				genres: [],
				status: type === "movie" ? "Released" : "Ended",
			});
		};
		const live = await startStack({ CATALOG_MODE: "live", TMDB_API_URL: tmdb.url, TMDB_API_KEY: fakeKeys.v3 });
		try {
			const from = ip();
			const response = await live.call("/api/demo", { body: {}, headers: from });
			expect(response.status).toBe(200);
			const headers = { cookie: cookieOf(response), ...from };
			const counts = await (await live.call("/api/library/counts", { headers })).json();
			expect(counts).toMatchObject({ all: 40 });
			const library = await (await live.call("/api/library?limit=50", { headers })).json();
			expect(JSON.stringify(library)).not.toContain("900000");
		} finally {
			await live.stop();
			tmdb.stop();
		}
	}, 30_000);
});
