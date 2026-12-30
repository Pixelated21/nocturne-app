/** The real API in live mode against the fake TMDB, for the catalogue's failure and URL specs. */
import { createApp } from "../apps/server/src/app";
import { compose } from "../apps/server/src/compose";
import { migrateDatabase } from "../packages/db/src/migrate";
import { parseServerEnv } from "../packages/env/src/server";
import { createTestDatabase } from "../tests/support/db";
import { fakeKeys, startFakeTmdb } from "../tests/support/fake-tmdb";

const fake = startFakeTmdb({ hangMs: 3000, slowMs: 1500 });
const database = await createTestDatabase();
await migrateDatabase(database.url);
const env = parseServerEnv({
	...process.env,
	DATABASE_URL: database.url,
	CATALOG_MODE: "live",
	TMDB_API_KEY: fakeKeys.v3,
	TMDB_API_URL: fake.url,
	TMDB_TIMEOUT_MS: "300",
});
const { dependencies, db } = compose(env);
createApp(dependencies).listen(env.PORT);

process.once("SIGTERM", async () => {
	fake.stop();
	await db.$client.end();
	await database.drop();
	process.exit(0);
});
