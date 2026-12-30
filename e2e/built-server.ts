/** The shipped server bundle on a throwaway database, which it migrates itself. */
import { createTestDatabase } from "../tests/support/db";

const database = await createTestDatabase();
const server = Bun.spawn([process.execPath, "apps/server/dist/index.mjs"], {
	env: { ...process.env, DATABASE_URL: database.url },
	stdout: "inherit",
	stderr: "inherit",
});

process.once("SIGTERM", async () => {
	server.kill();
	await server.exited;
	await database.drop();
	process.exit(0);
});
