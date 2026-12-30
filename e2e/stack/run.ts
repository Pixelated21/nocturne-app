/**
 * S21.2: the whole e2e suite against the production-like stack. Builds the
 * images, starts them on 3201 and 3204 with an empty database, runs Playwright
 * with no servers of its own and removes the stack. Extra arguments go to
 * Playwright.
 */
import { $ } from "bun";
import { randomBytes } from "node:crypto";

import { fakeKeys } from "../../tests/support/fake-tmdb";

const env = {
	...process.env,
	E2E_STACK: "1",
	APP_PORT: "3201",
	POSTGRES_PORT: "55442",
	SERVER_TAG: "e2e",
	WEB_TAG: "e2e",
	GIT_SHA: "e2e",
	BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
	INTERNAL_PROXY_SECRET: randomBytes(32).toString("hex"),
	FAKE_TMDB_KEY: fakeKeys.v3,
};
const compose = (...args: string[]) =>
	$`docker compose -p nocturne-e2e -f docker-compose.yml -f e2e/stack/compose.e2e.yml ${args}`.env(env);

await compose("down", "-v", "--remove-orphans").quiet();
let code = 1;
try {
	await compose("build", "server", "web").quiet();
	// The live pair runs the images just built.
	await compose("up", "-d", "--no-build", "--wait").quiet();
	// A spec reads the built assets from disk.
	await $`bun run build`.quiet();
	code = (await $`bunx playwright test ${process.argv.slice(2)}`.env(env).nothrow()).exitCode;
} finally {
	await compose("down", "-v", "--remove-orphans").quiet();
}
process.exit(code);
