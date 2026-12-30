/** Regressions for the R1 review findings (security review). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import pg from "pg";

import { describeForLog } from "../../apps/server/src/http/errors";
import { readAniList } from "../../apps/server/src/modules/imports/anilist";
import { createImports } from "../../apps/server/src/modules/imports/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { importItems, importJobs } from "../../packages/db/src/schema/imports";
import { parseWebEnv } from "../../packages/env/src/server";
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
beforeEach(async () => {
	await db.execute(sql`delete from rate_limits`);
});

let serial = 0;
type Person = { id: string; handle: string; headers: Record<string, string> };

async function call(who: Person | null, path: string, method = "GET", body?: unknown) {
	const response = await stack.call(path, { method, body, headers: who?.headers });
	const text = await response.text();
	// biome-ignore lint/suspicious/noExplicitAny: test reads many shapes
	return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
}

async function person(kind: "user" | "demo" = "user"): Promise<Person> {
	const from = { "x-real-ip": `198.51.140.${++serial}` };
	const response = await stack.call("/api/auth/sign-up/email", {
		body: { email: `r1-${serial}@example.test`, password: "correct-horse-battery", name: "R" },
		headers: from,
	});
	expect(response.status).toBe(200);
	const headers = { cookie: cookieOf(response), ...from };
	const handle = `review_${serial}`;
	await stack.call("/api/me/profile", { method: "PATCH", headers, body: { handle } });
	const me = (await (await stack.call("/api/me", { headers })).json()) as { user: { id: string } };
	if (kind === "demo") {
		await db.execute(sql`update user_profile set kind = 'demo' where user_id = ${me.user.id}`);
	}
	return { id: me.user.id, handle, headers };
}

async function party(who: Person, visibility = "public") {
	const made = await call(who, "/api/parties", "POST", { name: "Left behind", visibility, maxSize: 6 });
	expect(made.status).toBe(200);
	const id = made.body.id as string;
	return { id, code: (await call(who, `/api/parties/${id}`)).body.joinCode as string };
}

const listed = async (who: Person) =>
	(await call(who, "/api/parties?limit=50")).body.items.map((item: { id: string }) => item.id);

describe("M1 one demo cannot reach another's party without its code", () => {
	test("a public demo party is not listed, opened or joined by id", async () => {
		const a = await person("demo");
		const b = await person("demo");
		const { id } = await party(a);
		expect(await listed(b)).not.toContain(id);
		expect((await call(b, `/api/parties/${id}`)).status).toBe(404);
		expect((await call(b, "/api/parties/join", "POST", { partyId: id })).status).toBe(404);
	});

	test("meeting by private code still works, and the host still sees their own", async () => {
		const a = await person("demo");
		const b = await person("demo");
		const { id, code } = await party(a);
		expect(await listed(a)).toContain(id);
		expect((await call(b, "/api/parties/join", "POST", { code })).status).toBe(200);
		expect((await call(b, `/api/parties/${id}`)).body.member).toBe(true);
		// Having left, the code is needed again.
		await call(b, `/api/parties/${id}/leave`, "POST");
		expect((await call(b, "/api/parties/join", "POST", { partyId: id })).status).toBe(404);
	});
});

describe("L1 log redaction covers every line", () => {
	test("nothing after params: survives in the message, stack or cause", () => {
		const error = new Error("Failed query: insert\nparams: first\nSECOND-LINE\n    at SECOND-TRICK", {
			cause: new Error("boom params: a\nCAUSE-LINE"),
		});
		const logged = JSON.stringify(describeForLog(error));
		expect(logged).not.toContain("SECOND");
		expect(logged).not.toContain("CAUSE-LINE");
		expect(logged).toContain("r1.test.ts");
	});
});

describe("L2 malformed input is refused, not a 500", () => {
	test("NUL in ids and bodies", async () => {
		const who = await person();
		const paths = [
			"/api/parties/%00",
			"/api/lists/%00",
			"/api/tracking/%00",
			"/api/titles/%00/reviews",
			"/api/shared-lists/%00",
			"/api/imports/%00",
			"/api/lists?titleId=%00",
		];
		for (const path of paths) {
			expect({ path, refused: [404, 422].includes((await call(who, path)).status) }).toEqual({ path, refused: true });
		}
		for (const [path, method] of [
			["/api/friends/%00", "DELETE"],
			["/api/blocks/%00", "PUT"],
			["/api/me/sessions/%00", "DELETE"],
		] as const) {
			const { status } = await call(who, path, method);
			expect({ path, refused: [404, 422].includes(status) }).toEqual({ path, refused: true });
		}
		expect([404, 422]).toContain((await call(who, "/api/parties/join", "POST", { partyId: "\u0000" })).status);
		expect([404, 422]).toContain((await call(who, "/api/notifications/read", "POST", { ids: ["\u0000"] })).status);
	});

	test("a cursor past any date", async () => {
		const who = await person();
		const cursor = "999999999999999_00000000-0000-0000-0000-000000000000";
		for (const path of ["/api/activity", "/api/notifications", "/api/parties"]) {
			expect([path, (await call(who, `${path}?cursor=${cursor}`)).status]).toEqual([path, 422]);
		}
	});

	test("AniList notes are cleaned like other text", () => {
		const entry = { series_type: 0, series_id: 1, status: 2, score: 5, progress: 1, notes: "a\u0000b\ud800c" };
		const { rows } = readAniList(new TextEncoder().encode(JSON.stringify({ lists: [entry] })), {});
		expect(rows[0]?.review).toBe("ab\ufffdc");
	});
});

describe("L3 handle checks are limited", () => {
	test("lookups, availability and handle changes share one limit", async () => {
		const who = await person();
		await db.execute(sql`delete from rate_limits`);
		for (let n = 0; n < 20; n++) {
			await call(who, "/api/people/nobody_here");
			await call(who, "/api/me/handle-available?h=nobody_here");
			await call(who, "/api/me/profile", "PATCH", { handle: who.handle.toUpperCase() });
		}
		expect((await call(who, "/api/people/nobody_here")).status).toBe(429);
		expect((await call(who, "/api/me/handle-available?h=nobody_here")).status).toBe(429);
		expect((await call(who, "/api/me/profile", "PATCH", { handle: "another_one" })).status).toBe(429);
		// Settings that test no handle are not held back.
		expect((await call(who, "/api/me/profile", "PATCH", { region: "JM" })).status).toBe(200);
	});

	test("a demo gets no answer about real handles", async () => {
		const real = await person();
		const demo = await person("demo");
		const answer = await call(demo, `/api/me/handle-available?h=${real.handle}`);
		expect(answer.status).toBe(403);
		expect(answer.body.error.code).toBe("DEMO_RESTRICTED");
	});
});

describe("L5 a host's block removes that person from the party", () => {
	test("the guest is out and cannot return", async () => {
		const host = await person();
		const guest = await person();
		const { id, code } = await party(host);
		expect((await call(guest, "/api/parties/join", "POST", { partyId: id })).status).toBe(200);
		expect((await call(host, `/api/blocks/${guest.id}`, "PUT")).status).toBe(200);
		const members = (await call(host, `/api/parties/${id}`)).body.members;
		expect(members.map((member: { id: string }) => member.id)).toEqual([host.id]);
		await call(host, `/api/blocks/${guest.id}`, "DELETE");
		expect((await call(guest, "/api/parties/join", "POST", { code })).status).toBe(404);
	});
});

describe("L6 two retention runs keep import counts", () => {
	test("parallel runs", async () => {
		const who = await person();
		const finishedAt = new Date(Date.now() - 30 * 86_400_000);
		const jobs = Array.from({ length: 60 }, () => Bun.randomUUIDv7());
		await db.insert(importJobs).values(
			jobs.map((id) => ({ id, userId: who.id, source: "letterboxd" as const, status: "done" as const, counts: {} as never, finishedAt })),
		);
		for (const jobId of jobs) {
			await db.insert(importItems).values(
				Array.from({ length: 5 }, (_, rowNo) => ({
					id: Bun.randomUUIDv7(),
					jobId,
					rowNo,
					raw: {} as never,
					matchState: "matched" as const,
				})),
			);
		}
		const imports = createImports({ db, titles: { source: "fixtures" } } as never);
		await Promise.all([imports.retain(), imports.retain()]);
		const rows = await db.select({ counts: importJobs.counts }).from(importJobs).where(eq(importJobs.userId, who.id));
		expect(rows.filter((row) => (row.counts as { matched?: number }).matched === 5)).toHaveLength(60);
	});
});

describe("L7 a held migration lock is reported", () => {
	test("the wait ends and names the lock", async () => {
		const holder = new pg.Client({ connectionString: stack.database.url });
		await holder.connect();
		try {
			await holder.query("select pg_advisory_lock(7201001)");
			const outcome = await Promise.race([
				migrateDatabase(stack.database.url, { lockWaitMs: 500 }).then(
					() => "applied",
					(error: Error) => error.message,
				),
				Bun.sleep(3000).then(() => "still waiting"),
			]);
			expect(outcome).toContain("advisory lock 7201001");
		} finally {
			await holder.end();
		}
	});
});

describe("L8 the web app needs the trusted header in production", () => {
	const env = {
		INTERNAL_API_URL: "http://server:3000",
		PUBLIC_ORIGIN: "https://nocturne.example",
		INTERNAL_PROXY_SECRET: "x".repeat(32),
	};
	test("production refuses without it; development does not", () => {
		expect(() => parseWebEnv({ ...env, NODE_ENV: "production" })).toThrow("TRUSTED_IP_HEADER");
		expect(() => parseWebEnv(env)).not.toThrow();
	});
});
