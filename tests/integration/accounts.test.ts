import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { SQL } from "bun";

import { cookieOf, origin, startStack } from "../support/server";

let stack: Awaited<ReturnType<typeof startStack>>;
let sql: SQL;

beforeAll(async () => {
	stack = await startStack();
	sql = new SQL(stack.database.url);
}, 60_000);
afterAll(async () => {
	await sql.end();
	await stack.stop();
});

let addresses = 0;
/** Every caller gets its own address so limits from other tests do not apply. */
const address = () => ({ "x-real-ip": `198.51.100.${++addresses}` });
const password = "correct-horse-battery";

async function signUp(email: string, name = "Sam") {
	const ip = address();
	const response = await stack.call("/api/auth/sign-up/email", {
		body: { email, password, name },
		headers: ip,
	});
	expect(response.status).toBe(200);
	return { cookie: cookieOf(response), ...ip };
}

// biome-ignore lint/suspicious/noExplicitAny: response bodies are asserted field by field
const json = async (response: Response): Promise<any> => response.json();

describe("S02.1 sign up, onboarding, session, sign out", () => {
	test("sign up creates a profile, onboarding saves, sign out ends the session on the server", async () => {
		const headers = await signUp("first@example.test");

		const before = await json(await stack.call("/api/me", { headers }));
		expect(before.profile.kind).toBe("user");
		expect(before.profile.onboardedAt).toBeNull();
		expect(before.profile.handle).toMatch(/^user_[0-9a-f]{12}$/);

		const saved = await stack.call("/api/me/profile", {
			method: "PATCH",
			headers,
			body: {
				handle: "Sam_W",
				preferredTypes: ["movie", "anime"],
				preferredGenres: [18, 53],
				region: "JM",
				onboarded: true,
			},
		});
		expect(saved.status).toBe(200);

		const after = await json(await stack.call("/api/me", { headers }));
		expect(after.profile).toMatchObject({
			handle: "sam_w",
			preferredTypes: ["movie", "anime"],
			preferredGenres: [18, 53],
			region: "JM",
		});
		expect(typeof after.profile.onboardedAt).toBe("string");
		expect(after.user).toEqual({ id: after.user.id, name: "Sam", email: "first@example.test" });

		expect((await stack.call("/api/auth/sign-out", { body: {}, headers })).status).toBe(200);
		// The same cookie is replayed: the server must have deleted the session.
		expect((await stack.call("/api/me", { headers })).status).toBe(401);
	});

	test("passwords under 10 characters and oversized names are refused", async () => {
		for (const body of [
			{ email: "short@example.test", password: "123456789", name: "A" },
			{ email: "long@example.test", password, name: "x".repeat(81) },
		]) {
			const response = await stack.call("/api/auth/sign-up/email", { body, headers: address() });
			expect(response.status).toBe(400);
		}
		const [{ n }] =
			await sql`select count(*)::int as n from "user" where email like 'long@%' or email like 'short@%'`;
		expect(n).toBe(0);
	});

	test("a missing profile is repaired on the next request", async () => {
		const headers = await signUp("repair@example.test");
		await sql`delete from user_profile where user_id = (select id from "user" where email = 'repair@example.test')`;
		const me = await json(await stack.call("/api/me", { headers }));
		expect(me.profile.kind).toBe("user");
	});

	test("invalid profile bodies are 422 and change nothing (D1)", async () => {
		const headers = await signUp("d1@example.test");
		const before = await json(await stack.call("/api/me", { headers }));
		for (const body of [
			{ preferredGenres: [-4] },
			{ preferredTypes: ["podcast"] },
			{ region: "Narnia" },
			{ kind: "cast" },
			{ handle: "no spaces" },
		]) {
			const response = await stack.call("/api/me/profile", { method: "PATCH", headers, body });
			expect({ body, status: response.status }).toEqual({ body, status: 422 });
		}
		const after = await json(await stack.call("/api/me", { headers }));
		expect(after.profile).toEqual(before.profile);
	});
});

describe("S02.5 handles", () => {
	const setHandle = (headers: Record<string, string>, handle: string) =>
		stack.call("/api/me/profile", { method: "PATCH", headers, body: { handle } });

	test("handles are unique regardless of case", async () => {
		const a = await signUp("case-a@example.test");
		const b = await signUp("case-b@example.test");
		expect((await setHandle(a, "NightOwl")).status).toBe(200);
		const taken = await setHandle(b, "nightowl");
		expect(taken.status).toBe(409);
		expect((await json(taken)).error.fields.handle).toBeString();
		const check = await stack.call("/api/me/handle-available?h=NIGHTOWL", { headers: b });
		expect(await json(check)).toEqual({ available: false });
		// Keeping your own handle is not a conflict.
		expect((await setHandle(a, "nightowl")).status).toBe(200);
	});

	test("handles stay unique under a race", async () => {
		const users: Awaited<ReturnType<typeof signUp>>[] = [];
		for (let i = 0; i < 5; i++) users.push(await signUp(`race-${i}@example.test`));
		const statuses = await Promise.all(
			users.map(async (user, i) => (await setHandle(user, i % 2 ? "Racer" : "racer")).status),
		);
		expect(statuses.sort()).toEqual([200, 409, 409, 409, 409]);
	});

	test("reserved names are refused", async () => {
		const headers = await signUp("reserved@example.test");
		for (const handle of ["admin", "Nocturne", "support", "demo"]) {
			expect((await setHandle(headers, handle)).status).toBe(422);
		}
	});
});

describe("S02.6 disabled paths and Origin", () => {
	test("disabled Better Auth paths return 404", async () => {
		const headers = await signUp("disabled@example.test");
		for (const path of [
			"/update-user",
			"/change-email",
			"/delete-user",
			"/delete-user/callback",
			"/request-password-reset",
			"/reset-password",
			"/reset-password/token",
			"/send-verification-email",
			"/update-user/",
		]) {
			for (const method of ["GET", "POST"]) {
				const response = await stack.call(`/api/auth${path}`, {
					method,
					headers,
					...(method === "POST" && { body: {} }),
				});
				expect({ path, method, status: response.status }).toEqual({ path, method, status: 404 });
			}
		}
	});

	test("a foreign or missing Origin on a write is 403 and writes nothing", async () => {
		const headers = await signUp("origin@example.test");
		for (const origin of ["https://evil.test", "http://localhost:3001.evil.test", "null", ""]) {
			const response = await stack.call("/api/me/profile", {
				method: "PATCH",
				headers: { ...headers, origin },
				body: { region: "GB" },
			});
			expect(response.status).toBe(403);
			const signup = await stack.call("/api/auth/sign-up/email", {
				body: { email: "csrf@example.test", password, name: "C" },
				headers: { ...address(), origin },
			});
			expect(signup.status).toBe(403);
		}
		expect((await json(await stack.call("/api/me", { headers }))).profile.region).toBe("US");
		const [{ n }] =
			await sql`select count(*)::int as n from "user" where email = 'csrf@example.test'`;
		expect(n).toBe(0);
	});
});

const signIn = (email: string, pass: string, headers: Record<string, string>) =>
	stack.call("/api/auth/sign-in/email", { body: { email, password: pass }, headers });

describe("S02.2 sign-in limits under NODE_ENV=production", () => {
	test("the 11th sign-in from one address in 5 minutes is 429 with Retry-After; a second address is unaffected (D3)", async () => {
		await signUp("limit@example.test");
		const attacker = { "x-real-ip": "203.0.113.10" };
		for (let i = 0; i < 10; i++) {
			// Different emails: only the address limit is in play.
			expect((await signIn(`nobody-${i}@example.test`, password, attacker)).status).toBe(401);
		}
		const blocked = await signIn("limit@example.test", password, attacker);
		expect(blocked.status).toBe(429);
		const retryAfter = Number(blocked.headers.get("retry-after"));
		expect(retryAfter).toBeGreaterThan(0);
		expect(retryAfter).toBeLessThanOrEqual(300);
		expect((await json(blocked)).error).toMatchObject({ code: "RATE_LIMITED", retryAfter });

		const other = await signIn("limit@example.test", password, { "x-real-ip": "203.0.113.11" });
		expect(other.status).toBe(200);
	});

	test("10 failures for one email in 15 minutes block it from any address; successes do not count", async () => {
		await signUp("victim@example.test");
		for (let i = 0; i < 3; i++) {
			expect((await signIn("victim@example.test", password, address())).status).toBe(200);
		}
		const statuses = await Promise.all(
			Array.from({ length: 20 }, (_, i) => {
				const email = i % 2 ? "Victim@Example.test" : "victim@example.test";
				return signIn(email, "wrong-password-x", address()).then((r) => r.status);
			}),
		);
		expect(statuses.filter((s) => s === 401)).toHaveLength(10);
		expect(statuses.filter((s) => s === 429)).toHaveLength(10);
		expect((await signIn("victim@example.test", password, address())).status).toBe(429);
		const keys = await sql`select key from rate_limits`;
		expect(JSON.stringify(keys)).not.toContain("victim");
	});

	test("form-encoded and odd-path sign-ins cannot dodge the per-email limit", async () => {
		await signUp("form@example.test");
		const attempt = (path: string, type: string, password_: string) =>
			fetch(`${stack.url}${path}`, {
				method: "POST",
				headers: { origin, "content-type": type, ...address() },
				body: type.includes("json")
					? JSON.stringify({ email: "form@example.test", password: password_ })
					: new URLSearchParams({ email: "form@example.test", password: password_ }).toString(),
			});
		const form = "application/x-www-form-urlencoded";
		expect((await attempt("/api/auth/sign-in/email", form, password)).status).toBe(422);
		// Any spelling Better Auth still answers must be counted.
		const paths = ["/api/auth//sign-in/email", "/api/auth/sign-in//email", "/api/auth/sign-in/email/"];
		let answered = 0;
		for (let i = 0; i < 30; i++) {
			const path = paths[i % paths.length] as string;
			const { status } = await attempt(path, "application/json", "wrong-password-x");
			if (status === 401) answered++;
		}
		expect(answered).toBeLessThanOrEqual(10);
	});

	test("a signed-in caller gets 5 password checks per hour from one address", async () => {
		const headers = await signUp("verify@example.test");
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) {
			const body = { password: "wrong-password-x" };
			statuses.push((await stack.call("/api/auth/verify-password", { body, headers })).status);
		}
		expect(statuses).toEqual([400, 400, 400, 400, 400, 429]);
	});

	test("sign-up is limited to 10 per hour per address", async () => {
		const ip = { "x-real-ip": "203.0.113.20" };
		const statuses: number[] = [];
		for (let i = 0; i < 11; i++) {
			const response = await stack.call("/api/auth/sign-up/email", {
				body: { email: `bulk-${i}@example.test`, password, name: "B" },
				headers: ip,
			});
			statuses.push(response.status);
		}
		expect(statuses).toEqual([...Array<number>(10).fill(200), 429]);
	});
});

describe("S02.4 parallel attempts over HTTP", () => {
	test("20 parallel sign-ins at a limit of 10 allow exactly 10", async () => {
		const ip = { "x-real-ip": "203.0.113.30" };
		const statuses = await Promise.all(
			Array.from({ length: 20 }, (_, i) =>
				signIn(`p-${i}@example.test`, password, ip).then((r) => r.status),
			),
		);
		expect(statuses.filter((s) => s === 401)).toHaveLength(10);
		expect(statuses.filter((s) => s === 429)).toHaveLength(10);
	});
});
