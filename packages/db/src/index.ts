import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "./schema";

export function createDb(url: string, onIdleError: (error: Error) => void = () => {}) {
	const db = drizzle({
		connection: { connectionString: url, connectionTimeoutMillis: 3000 },
		schema,
	});
	// Without a listener, a database restart would crash the process.
	db.$client.on("error", onIdleError);
	return db;
}

export type Db = ReturnType<typeof createDb>;

export const createDatabasePing = (db: Db) => async () => {
	await db.execute(sql`select 1`);
};
