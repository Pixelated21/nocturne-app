/** S19: account settings — password, sessions, privacy and account deletion (ARCHITECTURE.md sections 5.1, 7 and 9). */
import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createDb, type Db } from "../../packages/db/src/index";
import { cookieOf, origin, startStack } from "../support/server";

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
beforeEach(async () => {
	await db.execute(sql`delete from rate_limits`);
});

const password = "correct-horse-battery";
let serial = 0;
let address = 0;
const ip = () => ({ "x-real-ip": `198.51.${150 + Math.floor(++address / 250)}.${address % 250}` });

type Person = { id: string; handle: string; email: string; headers: Record<string, string> };

async function call(who: Person, path: string, method = "GET", body?: unknown) {
	const response = await stack.call(path, { method, body, headers: who.headers });
	const text = await response.text();
	// biome-ignore lint/suspicious/noExplicitAny: test reads many shapes
	return { status: response.status, body: (text ? JSON.parse(text) : null) as any, response };
}

async function person(): Promise<Person> {
	const from = ip();
	const email = `settings${++serial}@example.test`;
	const response = await stack.call("/api/auth/sign-up/email", {
		body: { email, password, name: "S" },
		headers: from,
	});
	expect(response.status).toBe(200);
	const headers = { cookie: cookieOf(response), ...from };
	const handle = `settings_${serial}`;
	await stack.call("/api/me/profile", { method: "PATCH", headers, body: { handle } });
	const me = (await (await stack.call("/api/me", { headers })).json()) as { user: { id: string } };
	return { id: me.user.id, handle, email, headers };
}

/** The same account in a second browser. */
async function signIn(who: Person, secret = password): Promise<Person> {
	const from = { ...ip(), "user-agent": "Second browser" };
	const response = await stack.call("/api/auth/sign-in/email", {
		body: { email: who.email, password: secret },
		headers: from,
	});
	expect(response.status).toBe(200);
	return { ...who, headers: { cookie: cookieOf(response), ...from } };
}

const change = (who: Person, currentPassword: string, newPassword = "another-horse-battery") =>
	call(who, "/api/auth/change-password", "POST", { currentPassword, newPassword });

const befriend = async (a: Person, b: Person) => {
	await call(a, "/api/friends/requests", "POST", { handle: b.handle });
	expect((await call(b, `/api/friends/requests/${a.id}/accept`, "POST")).status).toBe(200);
};

const count = async (query: ReturnType<typeof sql>) => Number((await db.execute<{ n: string }>(query)).rows[0]?.n);

describe("S19.1 changing the password", () => {
	test("signs out every other session and keeps this one", async () => {
		const here = await person();
		const there = await signIn(here);

		const changed = await change(here, password);
		expect(changed.status).toBe(200);

		expect((await call(there, "/api/me")).status).toBe(401);
		const kept = { ...here, headers: { ...here.headers, cookie: cookieOf(changed.response) } };
		expect((await call(kept, "/api/me")).status).toBe(200);
		await signIn(here, "another-horse-battery");
	});

	test("refuses a wrong current password, then limits the account", async () => {
		const who = await person();
		// A new address each time: Better Auth also limits this route per address.
		const moved = () => ({ ...who, headers: { ...who.headers, ...ip() } });
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) statuses.push((await change(moved(), "wrong-password-x")).status);
		expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
		// The right one is held too: the limit is per account.
		expect((await change(moved(), password)).status).toBe(429);
	});

	test("checking a password counts against the same limit from any address", async () => {
		const who = await person();
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) {
			const moved = { ...who, headers: { ...who.headers, ...ip() } };
			statuses.push((await call(moved, "/api/auth/verify-password", "POST", { password: "wrong-password-x" })).status);
		}
		expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
	});
});

describe("S19 sessions", () => {
	test("lists the caller's own sessions without any token", async () => {
		const who = await person();
		await signIn(who);
		await person();
		const listed = await call(who, "/api/me/sessions");
		expect(listed.status).toBe(200);
		expect(listed.body.items).toHaveLength(2);
		expect(listed.body.items.filter((item: { current: boolean }) => item.current)).toHaveLength(1);
		expect(listed.body.items.map((item: { userAgent: string }) => item.userAgent)).toContain("Second browser");
		for (const item of listed.body.items) {
			expect(Object.keys(item).sort()).toEqual(["createdAt", "current", "id", "userAgent"]);
		}
	});

	test("signs out one other session, never this one or somebody else's", async () => {
		const who = await person();
		const there = await signIn(who);
		const stranger = await person();
		const items = (await call(who, "/api/me/sessions")).body.items as { id: string; current: boolean }[];
		const other = items.find((item) => !item.current)?.id;
		const mine = items.find((item) => item.current)?.id;

		expect((await call(stranger, `/api/me/sessions/${other}`, "DELETE")).status).toBe(404);
		expect((await call(who, `/api/me/sessions/${mine}`, "DELETE")).status).toBe(409);
		expect((await call(there, "/api/me")).status).toBe(200);
		expect((await call(who, `/api/me/sessions/${other}`, "DELETE")).status).toBe(200);
		expect((await call(there, "/api/me")).status).toBe(401);
		expect((await call(who, "/api/me")).status).toBe(200);
	});

	test("signs out all the others at once", async () => {
		const who = await person();
		const second = await signIn(who);
		const third = await signIn(who);
		expect((await call(who, "/api/me/sessions", "DELETE")).status).toBe(200);
		expect((await call(second, "/api/me")).status).toBe(401);
		expect((await call(third, "/api/me")).status).toBe(401);
		expect((await call(who, "/api/me/sessions")).body.items).toHaveLength(1);
	});

	test("Better Auth's own session routes, which return tokens, are switched off", async () => {
		const who = await person();
		for (const [method, path] of [
			["GET", "list-sessions"],
			["POST", "revoke-session"],
			["POST", "revoke-sessions"],
			["POST", "revoke-other-sessions"],
			["POST", "update-session"],
		] as const) {
			const answer = await call(who, `/api/auth/${path}`, method, method === "POST" ? {} : undefined);
			expect([path, answer.status]).toEqual([path, 404]);
		}
	});
});

/** Every `(table, column)` that the schema points at `user`, so a new one cannot be missed. */
async function userColumns() {
	const found = await db.execute<{ table: string; column: string }>(sql`
		select c.conrelid::regclass::text as "table", a.attname as "column"
		from pg_constraint c
		join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
		where c.contype = 'f' and c.confrelid = 'public.user'::regclass
		order by 1, 2`);
	return found.rows;
}

/** Rows of any table that mention one of these anywhere, keys and JSON included. */
async function mentions(needles: string[]) {
	const { rows: tables } = await db.execute<{ name: string }>(
		sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
	);
	const found: Record<string, number> = {};
	for (const { name } of tables) {
		for (const needle of needles) {
			const n = await count(
				sql`select count(*) as n from ${sql.identifier(name)} t where strpos(to_jsonb(t)::text, ${needle}) > 0`,
			);
			if (n) found[name] = (found[name] ?? 0) + n;
		}
	}
	return found;
}

/** A socket in a party, resolving with the code it is closed with. */
async function socket(who: Person, partyId: string) {
	const ws = new WebSocket(`${stack.url.replace("http", "ws")}/api/parties/${partyId}/ws`, {
		headers: { ...who.headers, origin },
	} as unknown as string[]);
	const closed = new Promise<number>((resolve) => ws.addEventListener("close", (event) => resolve(event.code)));
	await new Promise<void>((resolve, reject) => {
		ws.addEventListener("message", () => resolve(), { once: true });
		ws.addEventListener("error", () => reject(new Error("socket failed")), { once: true });
	});
	return { ws, closed };
}

const host = async (who: Person) => {
	const made = await call(who, "/api/parties", "POST", { name: "Ferry night", visibility: "public", maxSize: 6 });
	expect(made.status).toBe(200);
	return made.body.id as string;
};

/** Something of this person's in every table that can hold it. */
async function fill(who: Person, friend: Person, other: Person) {
	await befriend(who, friend);
	expect((await call(who, `/api/blocks/${other.id}`, "PUT")).status).toBe(200);

	const title = await call(who, "/api/catalog/titles/tv/900000201");
	const titleId = title.body.id as string;
	const tracked = await call(who, `/api/tracking/${titleId}`, "PUT", { status: "watching", rating: 8 });
	expect(tracked.status).toBe(200);
	await call(who, `/api/tracking/${titleId}/episodes`, "PUT", { season: 1, episodes: [1], watched: true });
	expect((await call(who, `/api/titles/${titleId}/review`, "PUT", { body: "Good.", containsSpoilers: false })).status).toBe(200);
	const list = await call(who, "/api/lists", "POST", { name: "Keep" });
	expect((await call(who, `/api/lists/${list.body.id}/items/${titleId}`, "PUT", {})).status).toBe(200);

	await db.execute(sql`insert into import_jobs (id, user_id, source, status, counts)
		values (${`job-${who.id}`}, ${who.id}, 'letterboxd', 'done', '{}'::jsonb)`);
	await db.execute(sql`insert into import_items (job_id, row_no, raw, match_state)
		values (${`job-${who.id}`}, 1, '{}'::jsonb, 'skipped')`);

	// Their own party, with a guest; and a seat, a ban and a message in somebody else's.
	const hosted = await host(who);
	expect((await call(friend, "/api/parties/join", "POST", { partyId: hosted })).status).toBe(200);
	const theirs = await host(friend);
	expect((await call(who, "/api/parties/join", "POST", { partyId: theirs })).status).toBe(200);
	await db.execute(sql`insert into party_bans (party_id, user_id) values (${theirs}, ${who.id})`);
	await db.execute(sql`insert into party_messages (id, party_id, user_id, kind, body, client_id)
		values (${`msg-${theirs}`}, ${theirs}, ${who.id}, 'user', 'see you', 'c1')`);
	await db.execute(sql`insert into notifications (id, user_id, type, actor_id, dedupe_key)
		values (${`na-${theirs}`}, ${friend.id}, 'friend_accept', ${who.id}, 'theirs')`);
	await db.execute(sql`insert into notifications (id, user_id, type, actor_id, dedupe_key)
		values (${`n-${who.id}`}, ${who.id}, 'friend_accept', ${friend.id}, 'mine')`);
	return { hosted, theirs };
}

describe("S19.2 deleting the account", () => {
	test("needs the password", async () => {
		const who = await person();
		expect((await call(who, "/api/me", "DELETE", {})).status).toBe(422);
		const wrong = await call(who, "/api/me", "DELETE", { password: "wrong-password-x" });
		expect([wrong.status, wrong.body.error.fields.password]).toEqual([422, "That password is not right."]);
		expect((await call(who, "/api/me")).status).toBe(200);
	});

	test("limits password guesses", async () => {
		const who = await person();
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) {
			statuses.push((await call(who, "/api/me", "DELETE", { password: "wrong-password-x" })).status);
		}
		expect(statuses).toEqual([422, 422, 422, 422, 422, 429]);
		expect((await call(who, "/api/me", "DELETE", { password })).status).toBe(429);
	});

	test("removes every row of theirs in every table and ends hosted parties", async () => {
		const who = await person();
		const friend = await person();
		const other = await person();
		const elsewhere = await signIn(who);
		const { hosted, theirs } = await fill(who, friend, other);
		const guest = await socket(friend, hosted);
		const own = await socket(who, hosted);

		const columns = await userColumns();
		expect(columns.length).toBeGreaterThan(15);
		const rows = (table: string, column: string) =>
			count(sql`select count(*) as n from ${sql.raw(table)} where ${sql.identifier(column)} = ${who.id}`);
		for (const { table, column } of columns) {
			// Proves the fixture reaches each one. The second column of a pair can sit on either side.
			const paired = /^(friendships|blocks)$/.test(table) || column === "actor_id";
			if (!paired) expect([table, column, (await rows(table, column)) > 0]).toEqual([table, column, true]);
		}
		const emailKey = createHash("sha256").update(who.email).digest("hex");
		expect(Object.keys(await mentions([who.id, who.email, emailKey])).length).toBeGreaterThan(10);

		const gone = await call(who, "/api/me", "DELETE", { password });
		expect(gone.status).toBe(200);
		expect(gone.response.headers.getSetCookie().join()).toContain("Max-Age=0");

		for (const { table, column } of columns) {
			expect([table, column, await rows(table, column)]).toEqual([table, column, 0]);
		}
		expect(await mentions([who.id, who.email, emailKey])).toEqual({});
		expect(await guest.closed).toBe(4010);
		await own.closed;
		expect((await call(friend, `/api/parties/${hosted}`)).status).toBe(404);
		// Somebody else's party goes on.
		expect((await call(friend, `/api/parties/${theirs}`)).body.state).toBe("lobby");
		// What they said there stays, with no author.
		expect((await call(friend, `/api/parties/${theirs}`)).body.messages).toContainEqual(
			expect.objectContaining({ body: "see you", from: null }),
		);
		expect((await call(who, "/api/me")).status).toBe(401);
		expect((await call(elsewhere, "/api/me")).status).toBe(401);
		const again = await stack.call("/api/auth/sign-in/email", {
			body: { email: who.email, password },
			headers: ip(),
		});
		expect(again.status).toBe(401);
	}, 30_000);
});

describe("S19.3 private activity", () => {
	test("leaves a friend's feed at once, and returns when shared again", async () => {
		const who = await person();
		const friend = await person();
		await befriend(who, friend);
		const title = await call(who, "/api/catalog/titles/movie/900000101");
		await call(who, `/api/tracking/${title.body.id}`, "PUT", { status: "completed" });
		const feed = async () =>
			(await call(friend, "/api/activity?scope=friends")).body.items.map((item: { handle: string }) => item.handle);
		expect(await feed()).toContain(who.handle);

		await call(who, "/api/me/profile", "PATCH", { activityVisibility: "private" });
		expect(await feed()).not.toContain(who.handle);
		await call(who, "/api/me/profile", "PATCH", { activityVisibility: "friends" });
		expect(await feed()).toContain(who.handle);
	});
});

describe("S19.4 a demo", () => {
	test("is refused sessions and deletion on the server", async () => {
		const from = ip();
		const started = await stack.call("/api/demo", { body: {}, headers: from });
		expect(started.status).toBe(200);
		const demo = { id: "", handle: "", email: "", headers: { cookie: cookieOf(started), ...from } };
		for (const [method, path, body] of [
			["GET", "/api/me/sessions"],
			["DELETE", "/api/me/sessions"],
			["DELETE", "/api/me/sessions/anything"],
			["DELETE", "/api/me", { password }],
		] as const) {
			const answer = await call(demo, path, method, body);
			expect([method, path, answer.status, answer.body?.error?.code]).toEqual([method, path, 403, "DEMO_RESTRICTED"]);
		}
		expect((await call(demo, "/api/me")).status).toBe(200);
	}, 30_000);
});
