import { expect, test } from "bun:test";

import { SQL } from "bun";

import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";
import { serverEnv, spawnServer } from "../support/server";

async function snapshot(sql: SQL) {
	const columns =
		await sql`select table_schema, table_name, column_name, data_type from information_schema.columns
		where table_schema in ('public', 'drizzle') order by 1, 2, 3`;
	const applied = await sql`select hash from drizzle.__drizzle_migrations order by id`;
	return JSON.stringify({ columns, applied });
}

test("S02.8 migrating twice changes nothing (D10)", async () => {
	const database = await createTestDatabase();
	const sql = new SQL(database.url);
	try {
		await migrateDatabase(database.url);
		const first = await snapshot(sql);
		expect(first).toContain("user_profile");
		await migrateDatabase(database.url);
		expect(await snapshot(sql)).toBe(first);
		const naive = await sql`select table_name, column_name from information_schema.columns
			where table_schema = 'public' and data_type = 'timestamp without time zone'`;
		expect(naive).toHaveLength(0);
	} finally {
		await sql.end();
		await database.drop();
	}
}, 60_000);

test("S02.8 two servers starting together migrate once", async () => {
	const database = await createTestDatabase();
	const sql = new SQL(database.url);
	try {
		const servers = await Promise.all([1, 2].map(() => spawnServer(serverEnv(database.url))));
		for (const server of servers) {
			expect((await fetch(`${server.url}/api/ready`)).status).toBe(200);
		}
		const [row] =
			await sql`select count(*)::int as total, count(distinct hash)::int as distinct_hashes from drizzle.__drizzle_migrations`;
		expect(row.total).toBeGreaterThan(0);
		expect(row.total).toBe(row.distinct_hashes);
		await Promise.all(servers.map((server) => server.stop()));
	} finally {
		await sql.end();
		await database.drop();
	}
}, 60_000);
