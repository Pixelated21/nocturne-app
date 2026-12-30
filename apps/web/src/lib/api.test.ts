import type { App } from "@nocturne/server/app";
import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";

import { createApi } from "./create-api";
import { ApiRequestError, unwrap } from "./errors";

const app = new Elysia()
	.get("/api/when", () => ({ airDate: "2026-07-16", at: "2026-07-16T10:00:00.000Z" }))
	.get("/api/full", ({ status }) =>
		status(409, {
			error: { code: "PARTY_FULL", message: "This party is full.", fields: { name: "Taken" } },
		}),
	)
	.get("/api/proxy-down", () => new Response("<html>Bad gateway</html>", { status: 502 }));

const api = createApi<typeof app>(app);

describe("Eden client", () => {
	// Checked by `tsc`, not at run time: the function is never called.
	test("the client is typed from the server's routes (W4)", () => {
		const assertTypes = async () => {
			const real = createApi<App>("http://localhost");
			const health = await unwrap(real.api.health.get());
			health.version satisfies string;
			// @ts-expect-error: the server returns no such field
			health.uptime;
			// @ts-expect-error: the server has no such route
			real.api.nope.get();
		};
		expect(assertTypes).toBeFunction();
	});

	test("date-looking strings stay strings (parseDate: false)", async () => {
		const data = await unwrap(api.api.when.get());
		expect(data).toEqual({ airDate: "2026-07-16", at: "2026-07-16T10:00:00.000Z" });
	});

	test("an API error rejects instead of looking like empty data (W5)", async () => {
		const error = await unwrap(api.api.full.get()).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ApiRequestError);
		expect(error).toMatchObject({
			status: 409,
			code: "PARTY_FULL",
			message: "This party is full.",
			fields: { name: "Taken" },
		});
	});

	test("a non-envelope failure rejects as INTERNAL without the raw body", async () => {
		const error = await unwrap(api.api["proxy-down"].get()).catch((caught: unknown) => caught);
		expect(error).toMatchObject({ status: 502, code: "INTERNAL" });
		expect((error as Error).message).not.toContain("<html>");
	});
});
