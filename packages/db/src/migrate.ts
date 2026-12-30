import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

// The built server copies this folder next to its bundle (tsdown.config.ts).
const migrationsFolder = fileURLToPath(new URL("./migrations", import.meta.url));
const lockId = 7_201_001;

/**
 * Applies committed migrations. A session advisory lock makes servers that start
 * together take turns; closing the connection releases it, also after a crash.
 */
export async function migrateDatabase(url: string, { lockWaitMs = 60_000 } = {}) {
	const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
	await client.connect();
	try {
		await client.query("select set_config('lock_timeout', $1, false)", [`${lockWaitMs}ms`]);
		await client.query("select pg_advisory_lock($1)", [lockId]).catch((error) => {
			if (error.code !== "55P03") throw error;
			throw new Error(
				`Migrations did not run: advisory lock ${lockId} was still held after ${lockWaitMs} ms. ` +
					"Another server is migrating, or its connection is stuck.",
			);
		});
		// The limit is for this lock only; a migration may wait for its own.
		await client.query("set lock_timeout = 0");
		await migrate(drizzle(client), { migrationsFolder });
	} finally {
		await client.end();
	}
}
