/** S23: removing the sample catalogue when an installation switches to TMDB. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { readFileSync } from "node:fs";

import { createDb, type Db } from "../../packages/db/src/index";
import { cookieOf, startStack } from "../support/server";

const purge = readFileSync(new URL("../../scripts/purge-fixtures.sql", import.meta.url), "utf8");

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

const count = async (query: string) =>
	Number((await db.execute<{ n: string }>(sql.raw(`select count(*) as n from ${query}`))).rows[0]?.n);

test("refuses while a real account holds a sample title, then removes the sample data only", async () => {
	const demo = await stack.call("/api/demo", { body: {}, headers: { "x-real-ip": "198.51.121.1" } });
	expect(demo.status).toBe(200);
	const signUp = await stack.call("/api/auth/sign-up/email", {
		body: { email: "keeper@example.test", password: "correct-horse-battery", name: "keeper" },
		headers: { "x-real-ip": "198.51.121.2" },
	});
	expect(signUp.status).toBe(200);
	expect(cookieOf(signUp)).toBeTruthy();
	await db.execute(sql`insert into user_titles (user_id, title_id, status)
		select u.id, t.id, 'want' from "user" u, titles t
		where u.email = 'keeper@example.test' and t.source = 'fixture' limit 1`);

	const before = await count("titles");
	await expect(db.$client.query(purge)).rejects.toThrow("nothing was removed");
	expect(await count("titles")).toBe(before);

	await db.execute(sql`delete from user_titles using "user" u
		where user_id = u.id and u.email = 'keeper@example.test'`);
	await db.$client.query(purge);
	expect(await count("titles where source = 'fixture'")).toBe(0);
	expect(await count("user_profile where kind in ('demo', 'cast')")).toBe(0);
	expect(await count(`"user" where email = 'keeper@example.test'`)).toBe(1);
});
