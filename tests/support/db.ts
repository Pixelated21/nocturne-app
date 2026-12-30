import { randomBytes } from "node:crypto";

import { SQL } from "bun";

// The default is the throwaway local test container from the README.
export const adminUrl =
	process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://postgres:scratch@127.0.0.1:55440/postgres";

export async function createTestDatabase() {
	const name = `nocturne_test_${randomBytes(8).toString("hex")}`;
	const admin = new SQL(adminUrl);
	await admin.unsafe(`CREATE DATABASE ${name}`);
	const url = new URL(adminUrl);
	url.pathname = `/${name}`;
	return {
		name,
		url: url.toString(),
		/** Removes only the database this call created. */
		async drop() {
			await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
			await admin.end();
		},
	};
}
