import { afterAll, beforeAll, expect, test } from "bun:test";

import { createLimiter } from "../../apps/server/src/http/rate-limit";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
let now = Date.UTC(2026, 0, 1);

beforeAll(async () => {
	database = await createTestDatabase();
	await migrateDatabase(database.url);
	db = createDb(database.url);
}, 60_000);
afterAll(async () => {
	await db.$client.end();
	await database.drop();
});

test("S02.4 20 parallel attempts at a limit of 10 allow exactly 10", async () => {
	const limiter = createLimiter(db, () => now);
	const results = await Promise.all(
		Array.from({ length: 20 }, () => limiter.consume("race", { window: 60, max: 10 })),
	);
	expect(results.filter((r) => r.allowed)).toHaveLength(10);
});

test("the window is fixed: blocked attempts do not extend it", async () => {
	const limiter = createLimiter(db, () => now);
	const rule = { window: 60, max: 1 };
	expect(await limiter.consume("w", rule)).toEqual({ allowed: true, retryAfter: null });
	now += 45_000;
	expect(await limiter.consume("w", rule)).toEqual({ allowed: false, retryAfter: 15 });
	now += 15_000;
	expect((await limiter.consume("w", rule)).allowed).toBe(true);
});

test("sweep removes only windows older than a day", async () => {
	const limiter = createLimiter(db, () => now);
	await limiter.consume("old", { window: 60, max: 1 });
	now += 25 * 3_600_000;
	await limiter.consume("new", { window: 60, max: 1 });
	await limiter.sweep();
	const rows = await db.$client.query("select key from rate_limits");
	expect(rows.rows).toEqual([{ key: "new" }]);
});
