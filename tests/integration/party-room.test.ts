/** S16: party room, live connection and chat (ARCHITECTURE.md sections 5.2, 5.3 and 9). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createApp } from "../../apps/server/src/app";
import { compose } from "../../apps/server/src/compose";
import { roomDefaults } from "../../apps/server/src/realtime/party-hub";
import { createRoomConnection, type RoomStatus } from "../../apps/web/src/features/parties/connection";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { parseServerEnv } from "../../packages/env/src/server";
import { createTestDatabase } from "../support/db";
import { cookieOf, origin, serverEnv, spawnServer } from "../support/server";

const hostAwayMs = 1500;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let composed: ReturnType<typeof compose>;
let app: ReturnType<typeof createApp>;
let url: string;

const environment = (databaseUrl: string, extra: Record<string, string> = {}) =>
	serverEnv(databaseUrl, { NODE_ENV: "production", TRUSTED_IP_HEADER: "x-real-ip", ...extra });

beforeAll(async () => {
	database = await createTestDatabase();
	await migrateDatabase(database.url);
	composed = compose(parseServerEnv(environment(database.url)), {
		room: { recheckMs: 250, hostAwayMs },
	});
	app = createApp(composed.dependencies).listen(0);
	url = `http://127.0.0.1:${app.server?.port}`;
});
afterAll(async () => {
	composed.dependencies.room.shutdown();
	await app.stop(true);
	await composed.db.$client.end();
	await database.drop();
});
beforeEach(async () => {
	await composed.db.execute(sql`delete from rate_limits`);
});

type Person = { id: string; handle: string; headers: Record<string, string> };
let serial = 0;

async function call(who: Person, path: string, method = "GET", body?: unknown, base = url) {
	const response = await fetch(`${base}${path}`, {
		method,
		headers: { origin, ...who.headers, ...(body !== undefined && { "content-type": "application/json" }) },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await response.text();
	// biome-ignore lint/suspicious/noExplicitAny: test reads many shapes
	return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
}

async function person(base = url): Promise<Person> {
	const n = ++serial;
	const from = { "x-real-ip": `198.51.140.${n}` };
	const response = await fetch(`${base}/api/auth/sign-up/email`, {
		method: "POST",
		headers: { origin, "content-type": "application/json", ...from },
		body: JSON.stringify({ email: `room${n}@example.test`, password: "correct-horse-battery", name: "R" }),
	});
	expect(response.status).toBe(200);
	const who = { id: "", handle: `room_${n}`, headers: { cookie: cookieOf(response), ...from } };
	await call(who, "/api/me/profile", "PATCH", { handle: who.handle }, base);
	who.id = (await call(who, "/api/me", "GET", undefined, base)).body.user.id;
	return who;
}

async function party(guests = 1, base = url) {
	const host = await person(base);
	const made = await call(host, "/api/parties", "POST", { name: "Ferry", visibility: "public", maxSize: 6 }, base);
	expect(made.status).toBe(200);
	const id = made.body.id as string;
	const others: Person[] = [];
	for (let i = 0; i < guests; i++) {
		const guest = await person(base);
		expect((await call(guest, "/api/parties/join", "POST", { partyId: id }, base)).status).toBe(200);
		others.push(guest);
	}
	return { id, host, guests: others, guest: others[0] as Person };
}

// biome-ignore lint/suspicious/noExplicitAny: test reads many shapes
type Frame = any;

async function until<T>(read: () => T | undefined | false, ms = 3000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const value = read();
		if (value) return value;
		if (Date.now() > end) throw new Error("timed out");
		await Bun.sleep(10);
	}
}

const socketUrl = (id: string, base = url) => `${base.replace("http", "ws")}/api/parties/${id}/ws`;

async function connect(who: Person, id: string, base = url) {
	const socket = new WebSocket(socketUrl(id, base), { headers: { origin, ...who.headers } } as never);
	const frames: Frame[] = [];
	let closed: number | undefined;
	socket.onmessage = (event) => frames.push(JSON.parse(String(event.data)));
	socket.onclose = (event) => {
		closed = event.code;
	};
	await until(() => frames.some((f) => f.t === "welcome") || closed !== undefined);
	const chats = () => frames.filter((f) => f.t === "chat" && f.message.kind === "user").map((f) => f.message);
	return {
		socket,
		frames,
		chats,
		closed: () => closed,
		say: (body: string, clientId: string = crypto.randomUUID()) =>
			socket.send(JSON.stringify({ v: 1, t: "chat", clientId, body })),
		heard: (body: string) => until(() => chats().find((m) => m.body === body)),
		untilClosed: (ms?: number) => until(() => closed, ms),
	};
}

const stored = async (id: string, db = composed.db) =>
	(
		await db.execute<{ kind: string; body: string }>(
			sql`select kind, body from party_messages where party_id = ${id} order by created_at, id`,
		)
	).rows;
const userBodies = async (id: string) => (await stored(id)).filter((m) => m.kind === "user").map((m) => m.body);

describe("S16.1 chat between two real clients", () => {
	test("both directions, in order, stored once (P1)", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		expect(b.frames[0]).toMatchObject({ t: "welcome", self: guest.id, state: "lobby" });
		a.say("one");
		await b.heard("one");
		b.say("two");
		await a.heard("two");
		a.say("three", "same");
		a.say("three", "same");
		a.say("four");
		await b.heard("four");
		await until(() => a.chats().filter((m) => m.clientId === "same").length === 2);
		expect(b.chats().map((m) => m.body)).toEqual(["one", "two", "three", "four"]);
		expect(await userBodies(id)).toEqual(["one", "two", "three", "four"]);
		expect(b.chats()[0]).toMatchObject({ from: host.handle });
		const room = (await call(guest, `/api/parties/${id}`)).body;
		expect(room.messages.filter((m: Frame) => m.kind === "user").map((m: Frame) => m.body)).toEqual(
			await userBodies(id),
		);
		a.socket.close();
		await until(() => b.frames.some((f) => f.t === "presence" && f.userId === host.id && !f.online));
		b.socket.close();
	});

	test("a newer tab replaces the older one, without going offline", async () => {
		const { id, host, guest } = await party();
		const watcher = await connect(host, id);
		const first = await connect(guest, id);
		const second = await connect(guest, id);
		expect(await first.untilClosed()).toBe(4000);
		second.say("still here");
		await watcher.heard("still here");
		expect(watcher.frames.filter((f) => f.t === "presence" && f.userId === guest.id && !f.online)).toEqual([]);
		second.socket.close();
		watcher.socket.close();
	});
});

describe("S16 privacy and realms on the socket", () => {
	test("S09.4 no frame carries anyone's email", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		b.say("hello");
		await a.heard("hello");
		expect(JSON.stringify([a.frames, b.frames])).not.toContain("@example.test");
		a.socket.close();
		b.socket.close();
	});

	test("S14.4 a demo cannot open a real party's socket", async () => {
		const { id } = await party();
		const demo = await person();
		await composed.db.execute(sql`update user_profile set kind = 'demo' where user_id = ${demo.id}`);
		expect((await connect(demo, id)).frames).toEqual([]);
	});
});

describe("S16.2 the upgrade is refused (P3)", () => {
	const upgrade = (id: string, headers: Record<string, string>) =>
		fetch(`${url}/api/parties/${id}/ws`, {
			headers: {
				...headers,
				connection: "Upgrade",
				upgrade: "websocket",
				"sec-websocket-version": "13",
				"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
			},
		}).then((response) => response.status);

	test("no session, non-member, banned, ended, foreign Origin and missing Origin", async () => {
		const { id, host, guest } = await party();
		const outsider = await person();
		expect(await upgrade(id, { origin })).toBe(401);
		expect(await upgrade(id, { origin, ...outsider.headers })).toBe(404);
		expect(await upgrade(id, { ...guest.headers, origin: "https://evil.example" })).toBe(403);
		expect(await upgrade(id, guest.headers)).toBe(403);
		expect((await call(host, `/api/parties/${id}/members/${guest.id}/remove`, "POST")).status).toBe(200);
		expect(await upgrade(id, { origin, ...guest.headers })).toBe(404);
		expect((await call(host, `/api/parties/${id}/end`, "POST")).status).toBe(200);
		expect(await upgrade(id, { origin, ...host.headers })).toBe(410);
		const refused = await connect(outsider, id);
		expect(refused.frames).toEqual([]);
	});

	test("more than 20 connects a minute is refused", async () => {
		const { id, guest } = await party();
		const statuses: number[] = [];
		for (let i = 0; i < 21; i++) {
			const client = await connect(guest, id);
			statuses.push(client.frames.length ? 101 : 429);
			client.socket.close();
		}
		expect(statuses).toEqual([...Array(20).fill(101), 429]);
	});
});

describe("S16.3 removing and ending close sockets (P5)", () => {
	test("a removed member is closed within a second, cannot return, and the room is told", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		const started = Date.now();
		await call(host, `/api/parties/${id}/members/${guest.id}/remove`, "POST");
		expect(await b.untilClosed(1000)).toBe(4003);
		expect(Date.now() - started).toBeLessThan(1000);
		await a.heard(`nothing`).catch(() => null);
		expect(a.frames.some((f) => f.t === "chat" && f.message.body === `@${guest.handle} was removed.`)).toBe(true);
		expect((await connect(guest, id)).frames).toEqual([]);
		expect((await stored(id)).map((m) => m.body)).toEqual([
			`@${guest.handle} joined.`,
			`@${guest.handle} was removed.`,
		]);
		a.socket.close();
	}, 10_000);

	test("leaving closes that socket and writes a system message", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		await call(guest, `/api/parties/${id}/leave`, "POST");
		expect(await b.untilClosed(1000)).toBe(1000);
		await until(() => a.frames.some((f) => f.t === "chat" && f.message.body === `@${guest.handle} left.`));
		a.socket.close();
	});

	test("ending closes everyone", async () => {
		const { id, host, guests } = await party(2);
		const clients = await Promise.all([host, ...guests].map((who) => connect(who, id)));
		await call(host, `/api/parties/${id}/end`, "POST");
		for (const client of clients) expect(await client.untilClosed(1000)).toBe(4010);
		expect((await stored(id)).at(-1)?.body).toBe("The host ended the party.");
	});

	test("an expired party closes its sockets", async () => {
		const { id, host } = await party();
		const a = await connect(host, id);
		await composed.db.execute(sql`update parties set created_at = now() - interval '13 hours' where id = ${id}`);
		await composed.dependencies.parties.retain();
		expect(await a.untilClosed(1000)).toBe(4010);
	});

	test("a settings change is announced", async () => {
		const { id, host, guest } = await party();
		const b = await connect(guest, id);
		await call(host, `/api/parties/${id}`, "PATCH", { locked: true });
		await until(() => b.frames.some((f) => f.t === "party"));
		b.socket.close();
	});
});

describe("S16.4 signing out closes the socket", () => {
	test("signing out elsewhere closes it at once", async () => {
		const { id, guest } = await party();
		const b = await connect(guest, id);
		expect((await call(guest, "/api/auth/sign-out", "POST", {})).status).toBe(200);
		expect(await b.untilClosed(1000)).toBe(4001);
	});

	test("a session that ends by any other route is noticed at the next check, at most 60 s away", async () => {
		expect(roomDefaults.recheckMs).toBeLessThan(60_000);
		const { id, guest } = await party();
		const b = await connect(guest, id);
		await composed.db.execute(sql`delete from session where user_id = ${guest.id}`);
		expect(await b.untilClosed(2000)).toBe(4001);
	});
});

describe("S16 host away (section 5.3)", () => {
	test("guests see the host leave; after the wait the party ends as host_left", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		a.socket.close();
		await until(() => b.frames.some((f) => f.t === "presence" && f.userId === host.id && !f.online));
		expect(await b.untilClosed(hostAwayMs + 2000)).toBe(4010);
		const { rows } = await composed.db.execute<{ end_reason: string }>(
			sql`select end_reason from parties where id = ${id}`,
		);
		expect(rows[0]?.end_reason).toBe("host_left");
	}, 10_000);

	test("a host who signs out is away too", async () => {
		const { id, host, guest } = await party();
		await connect(host, id);
		const b = await connect(guest, id);
		await call(host, "/api/auth/sign-out", "POST", {});
		expect(await b.untilClosed(hostAwayMs + 2000)).toBe(4010);
	}, 10_000);

	test("a host back in time keeps the party", async () => {
		const { id, host, guest } = await party();
		const b = await connect(guest, id);
		(await connect(host, id)).socket.close();
		await Bun.sleep(hostAwayMs / 3);
		const again = await connect(host, id);
		await Bun.sleep(hostAwayMs);
		expect(b.closed()).toBeUndefined();
		again.socket.close();
		b.socket.close();
	}, 10_000);
});

describe("S16.6 bad input harms nobody else", () => {
	test("the sixth message in 5 seconds is refused and not stored", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		for (let i = 1; i <= 6; i++) b.say(`m${i}`, `c${i}`);
		const error = await until(() => b.frames.find((f) => f.t === "error"));
		expect(error).toMatchObject({ code: "RATE_LIMITED", clientId: "c6" });
		expect(error.retryAfter).toBeGreaterThan(0);
		a.say("fine");
		await b.heard("fine");
		expect(await userBodies(id)).toEqual(["m1", "m2", "m3", "m4", "m5", "fine"]);
		a.socket.close();
		b.socket.close();
	});

	test("a flood closes only the flooding socket", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		for (let i = 0; i < 80; i++) b.socket.send("x");
		expect(await b.untilClosed()).toBe(4008);
		a.say("unharmed");
		await a.heard("unharmed");
		a.socket.close();
	});

	test("bad JSON, an unknown type, a blank body and extra fields answer an error; 33 KB closes only its sender", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		const bad = [
			"{nope",
			"7",
			JSON.stringify({ v: 1, t: "shout" }),
			JSON.stringify({ v: 1, t: "chat", clientId: "x", body: "   " }),
			JSON.stringify({ v: 1, t: "chat", clientId: "y", body: "hi", from: "someone" }),
		];
		for (const frame of bad) b.socket.send(frame);
		await until(() => b.frames.filter((f) => f.t === "error" && f.code === "VALIDATION").length === bad.length);
		b.say("still works");
		await a.heard("still works");
		b.socket.send(JSON.stringify({ v: 1, t: "chat", clientId: "big", body: "x".repeat(33 * 1024) }));
		await b.untilClosed();
		a.say("after");
		await a.heard("after");
		expect(await userBodies(id)).toEqual(["still works", "after"]);
		a.socket.close();
	});
});

describe("S17 screen share on the socket", () => {
	type Client = Awaited<ReturnType<typeof connect>>;
	const frame = (client: Client, match: (f: Frame) => boolean) => until(() => client.frames.find(match));
	const session = (client: Client) => client.frames.find((f) => f.t === "welcome").sessionId as string;
	const send = (client: Client, body: Record<string, unknown>) => client.socket.send(JSON.stringify({ v: 1, ...body }));
	const share = (client: Client, on: boolean) => send(client, { t: "share", on, streamId: "stream-1" });
	const description = { type: "offer", sdp: "v=0" };

	test("a signal reaches only the named session, from whoever the server says (P2, P7)", async () => {
		const { id, host, guests } = await party(2);
		const a = await connect(host, id);
		const b = await connect(guests[0] as Person, id);
		const c = await connect(guests[1] as Person, id);
		const to = (guests[0] as Person).id;
		send(a, { t: "signal", to, sessionId: "an-old-tab", description });
		send(a, { t: "signal", to, sessionId: session(b), description });
		send(a, { t: "signal", to, sessionId: session(b), candidate: { candidate: "c", sdpMid: "0", sdpMLineIndex: 0 } });
		await frame(b, (f) => f.t === "signal" && f.candidate);
		const got = b.frames.filter((f) => f.t === "signal");
		expect(got).toHaveLength(2);
		expect(got[0]).toEqual({ v: 1, t: "signal", from: host.id, fromSessionId: session(a), description });
		expect(c.frames.filter((f) => f.t === "signal")).toEqual([]);
		send(a, { t: "signal", to, sessionId: session(b), description, from: (guests[1] as Person).id });
		send(a, { t: "signal", to, sessionId: session(b) });
		await until(() => a.frames.filter((f) => f.t === "error" && f.code === "VALIDATION").length === 2);
		for (const each of [a, b, c]) each.socket.close();
	});

	test("a guest's share message is refused and nobody is told (S17.6)", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		share(b, true);
		expect(await frame(b, (f) => f.t === "error")).toMatchObject({ code: "FORBIDDEN" });
		a.say("fence");
		await b.heard("fence");
		expect([...a.frames, ...b.frames].filter((f) => f.t === "share")).toEqual([]);
		expect((await call(host, `/api/parties/${id}`)).body.state).toBe("lobby");
		a.socket.close();
		b.socket.close();
	});

	test("sharing makes the party live, is told to latecomers, and ends for everyone (S17.2)", async () => {
		const { id, host, guests } = await party(2);
		const a = await connect(host, id);
		const b = await connect(guests[0] as Person, id);
		share(a, true);
		const on = { t: "share", userId: host.id, on: true, streamId: "stream-1" };
		expect(await frame(b, (f) => f.t === "share")).toMatchObject(on);
		await until(() => b.frames.some((f) => f.t === "party"));
		expect((await call(host, `/api/parties/${id}`)).body.state).toBe("live");
		const late = await connect(guests[1] as Person, id);
		expect(late.frames[0]).toMatchObject({ state: "live", sharing: { userId: host.id, streamId: "stream-1" } });
		expect(late.frames[0].members.find((m: Frame) => m.userId === host.id).sessionId).toBe(session(a));
		share(a, false);
		for (const each of [b, late]) await frame(each, (f) => f.t === "share" && !f.on);
		for (const each of [a, b, late]) each.socket.close();
	});

	test("a host who goes, or opens another tab, is no longer sharing (S17.5)", async () => {
		const { id, host, guest } = await party();
		const b = await connect(guest, id);
		const first = await connect(host, id);
		share(first, true);
		await frame(b, (f) => f.t === "share" && f.on);
		const second = await connect(host, id);
		await frame(b, (f) => f.t === "share" && !f.on);
		expect(second.frames[0].sharing).toBeNull();
		share(second, true);
		await until(() => b.frames.filter((f) => f.t === "share" && f.on).length === 2);
		second.socket.close();
		await until(() => b.frames.filter((f) => f.t === "share" && !f.on).length === 2);
		b.socket.close();
	});

	test("signals have their own allowance, and past 200 in 10 seconds the socket goes", async () => {
		const { id, host, guest } = await party();
		const a = await connect(host, id);
		const b = await connect(guest, id);
		const one = { t: "signal", to: guest.id, sessionId: session(b), description };
		for (let i = 0; i < 200; i++) send(a, one);
		await until(() => b.frames.filter((f) => f.t === "signal").length === 200);
		expect(a.closed()).toBeUndefined();
		send(a, one);
		expect(await a.untilClosed()).toBe(4008);
		b.socket.close();
	});
});

describe("S16.7 nothing is left behind", () => {
	test("500 connects and disconnects leave no rooms, timers or sockets", async () => {
		const open = createApp({ ...composed.dependencies, limiter: { consume: async () => ({ allowed: true, retryAfter: null }), refund: async () => {} } }).listen(0);
		const base = `http://127.0.0.1:${open.server?.port}`;
		const { id, host, guest } = await party();
		for (let i = 0; i < 500; i++) {
			const client = await connect(i % 2 ? host : guest, id, base);
			client.socket.close();
			await client.untilClosed();
		}
		await until(() => Object.values(composed.dependencies.room.stats()).every((n) => n === 0), hostAwayMs + 3000);
		expect(open.server?.pendingWebSockets).toBe(0);
		await open.stop(true);
	}, 90_000);
});

describe("S16.5 a server restart", () => {
	test("both clients reconnect and the chat has no gaps or duplicates", async () => {
		const restarted = await createTestDatabase();
		const port = 40_000 + Math.floor(Math.random() * 10_000);
		const env = environment(restarted.url, { PORT: String(port) });
		let server = await spawnServer(env);
		const base = server.url;
		const { id, host, guest } = await party(1, base);

		const client = (who: Person) => {
			const statuses: RoomStatus[] = [];
			const seen = new Map<string, string>();
			const add = (messages: { id: string; kind: string; body: string }[]) => {
				for (const m of messages) if (m.kind === "user") seen.set(m.id, m.body);
			};
			const refetch = async () => {
				const room = await call(who, `/api/parties/${id}`, "GET", undefined, base);
				add(room.body.messages);
				return true;
			};
			const connection = createRoomConnection({
				open: () => new WebSocket(socketUrl(id, base), { headers: { origin, ...who.headers } } as never),
				onStatus: (status) => statuses.push(status),
				onFrame: (frame) => {
					if (frame.t === "chat") add([frame.message]);
				},
				refetch,
			});
			return { connection, statuses, bodies: () => [...seen.values()] };
		};
		const a = client(host);
		const b = client(guest);
		try {
			await until(() => a.statuses.at(-1) === "open" && b.statuses.at(-1) === "open", 5000);
			a.connection.say("before");
			await until(() => b.bodies().includes("before"));
			await server.kill();
			await until(() => a.statuses.at(-1) === "reconnecting" && b.statuses.at(-1) === "reconnecting", 5000);
			b.connection.say("during");
			server = await spawnServer(env);
			await until(() => a.statuses.at(-1) === "open" && b.statuses.at(-1) === "open", 40_000);
			await until(() => a.bodies().includes("during"), 5000);
			a.connection.say("after");
			await until(() => b.bodies().includes("after"), 5000);
			expect(a.bodies()).toEqual(["before", "during", "after"]);
			expect(b.bodies()).toEqual(["before", "during", "after"]);
		} finally {
			a.connection.close();
			b.connection.close();
			await server.stop();
			await restarted.drop();
		}
	}, 60_000);
});

describe("S18 voice and host controls", () => {
	type Client = Awaited<ReturnType<typeof connect>>;
	const voice = (client: Client, on: boolean) => client.socket.send(JSON.stringify({ v: 1, t: "voice", on }));
	const frame = (client: Client, match: (f: Frame) => boolean) => until(() => client.frames.find(match));
	const mute = (who: Person, id: string, target: string, muted: boolean) =>
		call(who, `/api/parties/${id}/members/${target}/mute`, "POST", { muted });

	test("voice is a presence flag, told to the room and to latecomers (S18.2)", async () => {
		const { id, host, guests } = await party(2);
		const [one, two] = guests as [Person, Person];
		const a = await connect(host, id);
		const b = await connect(one, id);
		voice(b, true);
		await frame(a, (f) => f.t === "presence" && f.userId === one.id && f.voice === true);
		const late = await connect(two, id);
		expect(late.frames[0].members.find((m: Frame) => m.userId === one.id)).toMatchObject({ voice: true, muted: false });
		voice(b, false);
		await frame(a, (f) => f.t === "presence" && f.userId === one.id && f.voice === false);
		for (const each of [a, b, late]) each.socket.close();
	});

	test("the host mutes a member for everyone, and it survives their reload and rejoin (S18.3)", async () => {
		const { id, host, guests } = await party(2);
		const [one, two] = guests as [Person, Person];
		const a = await connect(host, id);
		const b = await connect(one, id);
		const c = await connect(two, id);
		expect((await mute(host, id, one.id, true)).status).toBe(200);
		for (const each of [a, b, c]) {
			await frame(each, (f) => f.t === "muted" && f.userId === one.id && f.muted === true);
		}
		// The member ignoring it changes nothing for the others.
		voice(b, true);
		const again = await connect(one, id);
		expect(again.frames[0].members.find((m: Frame) => m.userId === one.id)).toMatchObject({ muted: true });
		await call(one, `/api/parties/${id}/leave`, "POST");
		await call(one, "/api/parties/join", "POST", { partyId: id });
		const back = await connect(one, id);
		expect(back.frames[0].members.find((m: Frame) => m.userId === one.id)).toMatchObject({ muted: true });
		expect((await mute(host, id, one.id, false)).status).toBe(200);
		await frame(c, (f) => f.t === "muted" && f.userId === one.id && f.muted === false);
		expect((await mute(host, id, host.id, true)).status).toBe(409);
		expect((await mute(host, id, "nobody", true)).status).toBe(404);
		for (const each of [a, c, back]) each.socket.close();
	});

	test("every host action by a guest is refused and changes nothing (S18.4)", async () => {
		const { id, host, guests } = await party(2);
		const [one, two] = guests as [Person, Person];
		const before = (await call(host, `/api/parties/${id}`)).body;
		const actions: [string, string, unknown?][] = [
			[`/members/${two.id}/mute`, "POST", { muted: true }],
			[`/members/${two.id}/remove`, "POST"],
			["", "PATCH", { locked: true }],
			["", "PATCH", { visibility: "private" }],
			["/rotate-code", "POST"],
			["/start", "POST"],
			["/end", "POST"],
			["/invites", "POST", { userId: two.id }],
		];
		for (const [path, method, body] of actions) {
			const answer = await call(one, `/api/parties/${id}${path}`, method, body);
			expect([path, method, answer.status]).toEqual([path, method, 404]);
		}
		const after = (await call(host, `/api/parties/${id}`)).body;
		expect({ ...after, messages: [] }).toEqual({ ...before, messages: [] });
		const muted = await composed.db.execute(sql`select 1 from party_members where party_id = ${id} and muted`);
		expect(muted.rows).toEqual([]);
	});

	test("ice servers are STUN only, for members of an open party, six times an hour (S18.6)", async () => {
		const { id, host, guest } = await party();
		const ice = (who: Person) => call(who, `/api/parties/${id}/ice`, "POST");
		expect((await ice(guest)).body).toEqual({
			iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }],
			iceTransportPolicy: "all",
			relay: false,
		});
		expect((await ice(await person())).status).toBe(404);
		for (let i = 0; i < 5; i++) expect((await ice(guest)).status).toBe(200);
		expect((await ice(guest)).status).toBe(429);
		await call(host, `/api/parties/${id}/end`, "POST");
		expect((await ice(host)).status).toBe(410);
	});
});

describe("S18 the relay path, against a fake (S18.6)", () => {
	test("only current members of a live party get credentials; TURN_ENABLED=false never calls it", async () => {
		const issued: string[] = [];
		const relay = {
			async issue() {
				issued.push(`c${issued.length}`);
				return { id: issued.at(-1) as string, iceServers: [{ urls: "turn:relay.test", username: "u", credential: "c" }] };
			},
			async revoke() {},
			usedBytes: async () => 0,
		};
		for (const enabled of ["false", "true"]) {
			const made = compose(parseServerEnv(environment(database.url, { TURN_ENABLED: enabled })), { relay });
			const server = createApp(made.dependencies).listen(0);
			const base = `http://127.0.0.1:${server.server?.port}`;
			await made.dependencies.ice.poll();
			const { id, host, guest } = await party(1, base);
			const ice = (who: Person) => call(who, `/api/parties/${id}/ice`, "POST", undefined, base);
			expect((await ice(guest)).body.relay).toBe(false);
			await call(host, `/api/parties/${id}/start`, "POST", undefined, base);
			const live = (await ice(guest)).body;
			expect(live.relay).toBe(enabled === "true");
			// A public party with a relay hides members' addresses from each other.
			expect(live.iceTransportPolicy).toBe(enabled === "true" ? "relay" : "all");
			expect((await ice(await person(base))).status).toBe(404);
			await call(host, `/api/parties/${id}/members/${guest.id}/remove`, "POST", undefined, base);
			expect((await ice(guest)).status).toBe(404);
			expect(issued).toHaveLength(enabled === "true" ? 1 : 0);
			made.dependencies.ice.stop();
			made.dependencies.room.shutdown();
			await server.stop(true);
			await made.db.$client.end();
		}
	});

	test("TURN_ENABLED without a relay client stops the server", () => {
		expect(() => compose(parseServerEnv(environment(database.url, { TURN_ENABLED: "true" })))).toThrow("TURN_ENABLED");
	});
});
