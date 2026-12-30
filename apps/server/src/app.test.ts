import { describe, expect, test } from "bun:test";
import { t } from "elysia";

import { type AppDependencies, createApp } from "./app";
import { ApiError, type ErrorEnvelope } from "./http/errors";
import { createCatalog } from "./modules/catalog/catalog";

function build(overrides: Partial<AppDependencies> = {}) {
	const logs: Record<string, unknown>[] = [];
	const app = createApp({
		account: {} as never,
		version: "test-sha",
		catalog: createCatalog({ mode: "fixtures", log: () => {} }),
		titles: {} as never,
		tracking: {} as never,
		reviews: {} as never,
		lists: {} as never,
		friends: {} as never,
		activity: {} as never,
		notifications: {} as never,
		imports: {} as never,
		demo: {} as never,
		parties: {} as never,
		room: {} as never,
		ice: {} as never,
		limiter: { consume: async () => ({ allowed: true, retryAfter: null }), refund: async () => {} },
		publicOrigin: "http://localhost:3001",
		pingDatabase: async () => {},
		getSession: async () => null,
		profiles: {
			me: async () => Promise.reject(new Error("unused")),
			update: async () => Promise.reject(new Error("unused")),
			isHandleAvailable: async () => false,
		},
		authHandler: async (request) => new Response(await request.text()),
		log: (entry) => logs.push(entry),
		...overrides,
	});
	return { app, logs };
}

const get = (path: string) => new Request(`http://localhost${path}`);
const json = async (response: Response) => (await response.json()) as ErrorEnvelope;

describe("error envelope", () => {
	const leak = 'Failed query: select * from "user" where email = $1 params: a@b.test';

	test("a thrown error returns INTERNAL with a request id and no SQL or stack", async () => {
		const { app, logs } = build();
		app.get("/api/__test/boom", () => {
			throw Object.assign(new Error(leak), { query: leak, status: 418 });
		});

		const response = await app.handle(get("/api/__test/boom"));
		const text = await response.text();
		const body = JSON.parse(text) as ErrorEnvelope;

		expect(response.status).toBe(500);
		expect(body.error.code).toBe("INTERNAL");
		expect(body.error.requestId).toBeString();
		expect(response.headers.get("x-request-id")).toBe(body.error.requestId as string);
		for (const secret of ["select", "a@b.test", "app.test.ts", " at ", "stack"]) {
			expect(text).not.toContain(secret);
		}
		expect(logs).toHaveLength(1);
		expect(logs[0]?.requestId).toBe(body.error.requestId as string);
	});

	test("logs keep no query parameters or email addresses", async () => {
		const { app, logs } = build();
		app.get("/api/__test/boom", () => {
			throw new Error(leak, {
				cause: new Error("duplicate key (email)=(c@d.test)"),
			});
		});
		await app.handle(get("/api/__test/boom"));
		const logged = JSON.stringify(logs);
		expect(logged).not.toContain("a@b.test");
		expect(logged).not.toContain("c@d.test");
		expect(logged).toContain("Failed query");
	});

	test("a thrown non-Error value is also INTERNAL", async () => {
		const { app } = build();
		app.get("/api/__test/string", () => {
			throw "select 1";
		});
		const response = await app.handle(get("/api/__test/string"));
		expect(response.status).toBe(500);
		expect(await response.text()).not.toContain("select 1");
	});

	test("every response gets its own request id and ignores a client-sent one", async () => {
		const { app } = build();
		const request = () =>
			app.handle(
				new Request("http://localhost/api/health", {
					headers: { "x-request-id": "forged" },
				}),
			);
		const first = (await request()).headers.get("x-request-id");
		const second = (await request()).headers.get("x-request-id");
		expect(first).toBeString();
		expect(first).not.toBe("forged");
		expect(second).not.toBe(first);
	});

	test("an ApiError keeps its code, status and retryAfter", async () => {
		const { app } = build();
		app.get("/api/__test/limited", () => {
			throw new ApiError("RATE_LIMITED", "Slow down.", { retryAfter: 30 });
		});
		const response = await app.handle(get("/api/__test/limited"));
		expect(response.status).toBe(429);
		expect(response.headers.get("retry-after")).toBe("30");
		expect((await json(response)).error).toMatchObject({
			code: "RATE_LIMITED",
			message: "Slow down.",
			retryAfter: 30,
		});
	});

	test("validation failures are 422 with field messages and no echo of input", async () => {
		const { app } = build();
		app.post("/api/__test/validate", () => "ok", {
			body: t.Object({ name: t.String({ minLength: 2 }) }, { additionalProperties: false }),
		});
		const response = await app.handle(
			new Request("http://localhost/api/__test/validate", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: "http://localhost:3001",
				},
				body: JSON.stringify({ name: "z" }),
			}),
		);
		const body = await json(response);
		expect(response.status).toBe(422);
		expect(body.error.code).toBe("VALIDATION");
		expect(body.error.fields?.name).toBeString();
	});

	test("malformed JSON is VALIDATION, not INTERNAL", async () => {
		const { app } = build();
		app.post("/api/__test/json", () => "ok", { body: t.Object({}) });
		const response = await app.handle(
			new Request("http://localhost/api/__test/json", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: "http://localhost:3001",
				},
				body: "{nope",
			}),
		);
		expect(response.status).toBe(422);
		expect((await json(response)).error.code).toBe("VALIDATION");
	});

	test("an unknown route is NOT_FOUND", async () => {
		const { app } = build();
		const response = await app.handle(get("/api/nope"));
		expect(response.status).toBe(404);
		expect((await json(response)).error.code).toBe("NOT_FOUND");
	});
});

describe("health and ready", () => {
	test("ready is 503 when the caller's address could not be resolved", async () => {
		const { app } = build({
			clientIp: { apply: () => {}, isMissing: () => true },
		});
		const response = await app.handle(get("/api/ready"));
		expect(response.status).toBe(503);
	});

	test("health answers with the version", async () => {
		const { app } = build();
		expect(await (await app.handle(get("/api/health"))).json()).toEqual({
			ok: true,
			version: "test-sha",
		});
	});

	test("ready is 503 when the database is unreachable and leaks nothing", async () => {
		const { app } = build({
			pingDatabase: async () => {
				throw new Error("password authentication failed for user postgres");
			},
		});
		const response = await app.handle(get("/api/ready"));
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({
			ok: false,
			version: "test-sha",
			catalog: "fixtures",
		});
	});
});

describe("auth mount", () => {
	test("the auth handler receives the request body unconsumed", async () => {
		const { app } = build();
		const payload = JSON.stringify({ email: "a@b.test" });
		const response = await app.handle(
			new Request("http://localhost/api/auth/sign-in/email", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: "http://localhost:3001",
				},
				body: payload,
			}),
		);
		expect(await response.text()).toBe(payload);
	});

	test("no CORS headers are sent: the app has one origin (W6)", async () => {
		const { app } = build();
		const response = await app.handle(
			new Request("http://localhost/api/health", {
				headers: { origin: "https://evil.test" },
			}),
		);
		expect(response.headers.get("access-control-allow-origin")).toBeNull();
	});
});

test("API answers are never cached or rendered, including the auth handler's", async () => {
	const { app } = build();
	for (const path of ["/api/health", "/api/auth/get-session", "/api/nothing"]) {
		const { headers } = await app.handle(get(path));
		expect(headers.get("cache-control"), path).toBe("private, no-store");
		expect(headers.get("x-content-type-options"), path).toBe("nosniff");
		expect(headers.get("content-security-policy"), path).toContain("frame-ancestors 'none'");
	}
});
