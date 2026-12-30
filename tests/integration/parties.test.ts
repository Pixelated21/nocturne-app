/** S15: parties — create, find, join and manage (ARCHITECTURE.md sections 4, 5.1 and 5.3). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createParties } from "../../apps/server/src/modules/parties/service";
import { createDb, type Db } from "../../packages/db/src/index";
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
let serial = 0;
const ip = () => ({ "x-real-ip": `198.51.${130 + Math.floor(++address / 250)}.${address % 250}` });

type Person = { id: string; handle: string; headers: Record<string, string> };

async function call(who: Person, path: string, method = "GET", body?: unknown) {
	const response = await stack.call(path, { method, body, headers: who.headers });
	const text = await response.text();
	// biome-ignore lint/suspicious/noExplicitAny: test reads many shapes
	return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
}

/** Rows written directly: signing up through the API is rate limited and slow. */
async function person(kind: "user" | "demo" = "user"): Promise<Person> {
	const from = ip();
	const response = await stack.call("/api/auth/sign-up/email", {
		body: { email: `party${++serial}@example.test`, password: "correct-horse-battery", name: "P" },
		headers: from,
	});
	expect(response.status).toBe(200);
	const headers = { cookie: cookieOf(response), ...from };
	const handle = `party_${serial}`;
	await stack.call("/api/me/profile", { method: "PATCH", headers, body: { handle } });
	const me = (await (await stack.call("/api/me", { headers })).json()) as { user: { id: string } };
	if (kind === "demo") {
		await db.execute(sql`update user_profile set kind = 'demo' where user_id = ${me.user.id}`);
	}
	return { id: me.user.id, handle, headers };
}

async function host(settings: Record<string, unknown> = {}) {
	const who = await person();
	const made = await call(who, "/api/parties", "POST", {
		name: "Ferry night",
		visibility: "public",
		maxSize: 6,
		...settings,
	});
	expect(made.status).toBe(200);
	const id = made.body.id as string;
	const code = (await call(who, `/api/parties/${id}`)).body.joinCode as string;
	return { who, id, code };
}

const join = (who: Person, body: { code?: string; partyId?: string }) =>
	call(who, "/api/parties/join", "POST", body);
const listed = async (who: Person) =>
	(await call(who, "/api/parties?limit=50")).body.items.map((party: { id: string }) => party.id);
const befriend = async (a: Person, b: Person) => {
	await call(a, "/api/friends/requests", "POST", { handle: b.handle });
	await call(b, `/api/friends/requests/${a.id}/accept`, "POST");
};
const invites = async (who: Person) =>
	(await call(who, "/api/notifications")).body.items.filter(
		(item: { type: string }) => item.type === "party_invite",
	);

beforeEach(async () => {
	await db.execute(sql`delete from rate_limits`);
});

describe("S15.1 public and private parties", () => {
	test("a public party is listed and joinable", async () => {
		const { who, id } = await host();
		const guest = await person();
		expect(await listed(guest)).toContain(id);
		expect((await call(guest, `/api/parties/${id}`)).body).toMatchObject({ member: false, host: who.handle });
		expect((await join(guest, { partyId: id })).body).toEqual({ id });
		const room = (await call(guest, `/api/parties/${id}`)).body;
		expect(room).toMatchObject({
			member: true,
			role: "guest",
			state: "lobby",
			messages: [{ kind: "system", body: `@${guest.handle} joined.` }],
		});
		expect(room.members.map((m: { handle: string }) => m.handle)).toEqual([who.handle, guest.handle]);
	});

	test("a private party is not listed, and joining or reading it by id is 404 (P4)", async () => {
		const { id, code } = await host({ visibility: "private" });
		const guest = await person();
		expect(await listed(guest)).not.toContain(id);
		expect((await join(guest, { partyId: id })).status).toBe(404);
		expect((await call(guest, `/api/parties/${id}`)).status).toBe(404);
		expect((await join(guest, { code: ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} ` })).body).toEqual({ id });
	});

	test("a demo and a real person cannot see or join each other's parties", async () => {
		const real = await host();
		const demo = await person("demo");
		expect(await listed(demo)).not.toContain(real.id);
		expect((await join(demo, { partyId: real.id })).status).toBe(404);
		expect((await join(demo, { code: real.code })).status).toBe(404);
		expect((await call(demo, `/api/parties/${real.id}`)).status).toBe(404);
	});

	test("a blocked person neither sees nor joins the party", async () => {
		const { who, id, code } = await host();
		const guest = await person();
		await call(who, `/api/blocks/${guest.id}`, "PUT");
		expect(await listed(guest)).not.toContain(id);
		expect((await join(guest, { partyId: id })).status).toBe(404);
		expect((await join(guest, { code })).status).toBe(404);
	});
});

describe("S15.2 the last seat", () => {
	test("20 simultaneous joins for the last seat admit exactly one (P6)", async () => {
		const { id } = await host({ maxSize: 2 });
		const guests: Person[] = [];
		for (let i = 0; i < 20; i++) guests.push(await person());
		const answers = await Promise.all(guests.map((guest) => join(guest, { partyId: id })));
		expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
		expect(answers.filter((a) => a.body.error?.code === "PARTY_FULL")).toHaveLength(19);
		const seats = await db.execute<{ n: number }>(
			sql`select count(*)::int as n from party_members where party_id = ${id} and left_at is null`,
		);
		expect(seats.rows[0]?.n).toBe(2);
	}, 60_000);
});

describe("S15.3 sizes and codes", () => {
	test("a size of 1, 7 or -5 is refused, on create and on change (P6)", async () => {
		const who = await person();
		for (const maxSize of [1, 7, -5]) {
			const body = { name: "Sizes", visibility: "public", maxSize };
			expect((await call(who, "/api/parties", "POST", body)).status, `${maxSize}`).toBe(422);
		}
		const { who: owner, id } = await host();
		for (const maxSize of [1, 7, -5]) {
			expect((await call(owner, `/api/parties/${id}`, "PATCH", { maxSize })).status).toBe(422);
		}
	});

	test("codes come from a 32-character alphabet, differ, and only the host sees one (P7)", async () => {
		const one = await host();
		const two = await host();
		for (const { code } of [one, two]) expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
		expect(one.code).not.toBe(two.code);
		const guest = await person();
		await join(guest, { partyId: one.id });
		for (const path of [`/api/parties/${one.id}`, "/api/parties"]) {
			expect(JSON.stringify((await call(guest, path)).body)).not.toContain(one.code);
		}
		expect((await call(guest, `/api/parties/${one.id}/rotate-code`, "POST")).status).toBe(404);
	});

	test("rotating the code kills the old one", async () => {
		const { who, id, code } = await host({ visibility: "private" });
		const next = (await call(who, `/api/parties/${id}/rotate-code`, "POST")).body.joinCode;
		expect(next).not.toBe(code);
		const guest = await person();
		expect((await join(guest, { code })).status).toBe(404);
		expect((await join(guest, { code: next })).status).toBe(200);
	});
});

describe("S15.4 guessing codes", () => {
	test("wrong, ended and banned give the same answer", async () => {
		const ended = await host();
		await call(ended.who, `/api/parties/${ended.id}/end`, "POST");
		const banned = await host();
		const guest = await person();
		await join(guest, { code: banned.code });
		await call(banned.who, `/api/parties/${banned.id}/members/${guest.id}/remove`, "POST");

		const wrong = await join(guest, { code: "AAAAAAAA" });
		expect(wrong.status).toBe(404);
		for (const body of [{ code: ended.code }, { code: banned.code }, { code: "x" }]) {
			expect(await join(guest, body)).toEqual(wrong);
		}
		expect((await join(guest, { partyId: banned.id })).status).toBe(404);
		expect((await call(guest, `/api/parties/${banned.id}`)).status).toBe(404);
	});

	test("the 11th guess in 10 minutes is 429, and one address gets 30 an hour", async () => {
		const guest = await person();
		for (let i = 0; i < 10; i++) expect((await join(guest, { code: "AAAAAAAA" })).status).toBe(404);
		expect((await join(guest, { code: "AAAAAAAA" })).status).toBe(429);

		await db.execute(sql`delete from rate_limits`);
		const shared = ip();
		const statuses: number[] = [];
		for (let i = 0; i < 4; i++) {
			const who = await person();
			who.headers = { ...who.headers, ...shared };
			for (let n = 0; n < 8; n++) statuses.push((await join(who, { code: "AAAAAAAA" })).status);
		}
		expect(statuses.indexOf(429)).toBe(30);
	}, 30_000);
});

describe("S15.5 invites", () => {
	test("only friends can be invited, and are told once however often it is asked (P9)", async () => {
		const { who, id } = await host({ visibility: "private" });
		const friend = await person();
		const stranger = await person();
		await befriend(who, friend);
		const invite = (to: Person) => call(who, `/api/parties/${id}/invites`, "POST", { userId: to.id });
		expect((await invite(stranger)).status).toBe(404);
		expect(await invites(stranger)).toEqual([]);

		expect((await invite(friend)).body).toEqual({ sent: true });
		await call(friend, "/api/notifications/read", "POST", { all: true });
		for (let i = 0; i < 5; i++) expect((await invite(friend)).body).toEqual({ sent: false });
		const told = await invites(friend);
		expect(told).toHaveLength(1);
		expect(told[0]).toMatchObject({ handle: who.handle, party: { id, name: "Ferry night" }, read: true });

		// The invitation is what lets a friend into a private party without the code.
		expect((await call(friend, `/api/parties/${id}`)).body).toMatchObject({ member: false, invited: true });
		expect((await join(friend, { partyId: id })).status).toBe(200);
		expect((await call(friend, `/api/parties/${id}/invites`, "POST", { userId: who.id })).status).toBe(404);
	});

	test("an invitation dies with the friendship or a block", async () => {
		const { who, id } = await host({ visibility: "private" });
		for (const end of [
			(them: Person) => call(who, `/api/friends/${them.id}`, "DELETE"),
			(them: Person) => call(them, `/api/blocks/${who.id}`, "PUT"),
		]) {
			const friend = await person();
			await befriend(who, friend);
			await call(who, `/api/parties/${id}/invites`, "POST", { userId: friend.id });
			await end(friend);
			expect((await join(friend, { partyId: id })).status).toBe(404);
		}
	});

	test("20 invites an hour", async () => {
		const { who, id } = await host();
		const nobody = () => call(who, `/api/parties/${id}/invites`, "POST", { userId: "nobody" });
		for (let i = 0; i < 20; i++) expect((await nobody()).status).toBe(404);
		expect((await nobody()).status).toBe(429);
	});
});

describe("S15.6 locked, full and one hosted party", () => {
	test("locked and full say which, and members already in stay in", async () => {
		const { who, id, code } = await host({ maxSize: 3 });
		const inside = await person();
		await join(inside, { code });
		await call(who, `/api/parties/${id}`, "PATCH", { locked: true });
		const late = await person();
		expect((await join(late, { code })).body.error).toEqual({
			code: "PARTY_LOCKED",
			message: "The host has locked this party.",
		});
		expect((await join(inside, { code })).status).toBe(200);
		await call(who, `/api/parties/${id}`, "PATCH", { locked: false, maxSize: 2 });
		expect((await join(late, { code })).body.error).toEqual({ code: "PARTY_FULL", message: "This party is full." });
		expect((await call(inside, `/api/parties/${id}/leave`, "POST")).status).toBe(200);
		expect((await join(late, { code })).status).toBe(200);
		// Fewer seats than people in them is refused.
		await call(who, `/api/parties/${id}`, "PATCH", { maxSize: 3 });
		await join(inside, { code });
		expect((await call(who, `/api/parties/${id}`, "PATCH", { maxSize: 2 })).status).toBe(409);
	});

	test("a second hosted party is 409, also when both are asked for at once", async () => {
		const who = await person();
		const make = () => call(who, "/api/parties", "POST", { name: "Two", visibility: "public", maxSize: 4 });
		const both = await Promise.all([make(), make()]);
		expect(both.map((a) => a.status).sort()).toEqual([200, 409]);
		const id = both.find((a) => a.status === 200)?.body.id;
		expect((await call(who, `/api/parties/${id}/leave`, "POST")).status).toBe(409);
		expect((await call(who, `/api/parties/${id}/end`, "POST")).status).toBe(200);
		expect((await make()).status).toBe(200);
	});

	test("10 parties a day", async () => {
		const who = await person();
		const make = () => call(who, "/api/parties", "POST", { name: "Many", visibility: "public", maxSize: 4 });
		for (let i = 0; i < 10; i++) {
			const made = await make();
			expect(made.status).toBe(200);
			await call(who, `/api/parties/${made.body.id}/end`, "POST");
		}
		expect((await make()).status).toBe(429);
	});

	test("only the host manages; start makes it live; the list shows where the caller is", async () => {
		const { who, id } = await host();
		const guest = await person();
		await join(guest, { partyId: id });
		for (const [method, path, body] of [
			["PATCH", `/api/parties/${id}`, { name: "Mine now" }],
			["POST", `/api/parties/${id}/start`, undefined],
			["POST", `/api/parties/${id}/end`, undefined],
			["POST", `/api/parties/${id}/members/${who.id}/remove`, undefined],
		] as const) {
			expect((await call(guest, path, method, body)).status, path).toBe(404);
		}
		expect((await call(who, `/api/parties/${id}/start`, "POST")).status).toBe(200);
		expect((await call(guest, `/api/parties/${id}`)).body.state).toBe("live");
		expect((await call(guest, "/api/parties")).body.mine).toMatchObject([{ id, joined: true }]);
		await call(who, `/api/parties/${id}/end`, "POST");
		expect((await call(guest, `/api/parties/${id}`)).body).toMatchObject({ member: true, state: "ended" });
		expect((await call(guest, "/api/parties")).body.mine).toEqual([]);
	});
});

describe("S15.7 old parties", () => {
	test("after 12 hours a party ends; 7 days later it and its messages are gone", async () => {
		const { who, id } = await host();
		const hour = 3_600_000;
		const at = (ms: number) => createParties({ db, now: () => Date.now() + ms }).retain();
		const stored = async () =>
			(await db.execute<{ state: string; end_reason: string }>(sql`select state, end_reason from parties where id = ${id}`)).rows;
		await db.execute(
			sql`insert into party_messages (id, party_id, user_id, kind, body, client_id) values ('m-old', ${id}, ${who.id}, 'user', 'hi', 'c1')`,
		);
		await at(11 * hour);
		expect((await stored())[0]?.state).toBe("lobby");
		await at(12 * hour + 60_000);
		expect(await stored()).toEqual([{ state: "ended", end_reason: "expired" }]);
		await at(6 * 24 * hour);
		expect(await stored()).toHaveLength(1);
		await at(8 * 24 * hour);
		expect(await stored()).toEqual([]);
		expect((await db.execute(sql`select 1 from party_messages where party_id = ${id}`)).rows).toEqual([]);
	});

	test("a room shows the last 50 messages in order", async () => {
		const { who, id } = await host();
		for (let i = 0; i < 55; i++) {
			await db.execute(
				sql`insert into party_messages (id, party_id, user_id, kind, body, client_id, created_at)
				values (${`${id}-${i}`}, ${id}, ${who.id}, 'user', ${`line ${i}`}, ${`c${i}`}, now() + ${`${i} seconds`}::interval)`,
			);
		}
		const { messages } = (await call(who, `/api/parties/${id}`)).body;
		expect(messages).toHaveLength(50);
		expect([messages[0].body, messages[49].body]).toEqual(["line 5", "line 54"]);
		expect(messages[0].from).toBe(who.handle);
	});
});
