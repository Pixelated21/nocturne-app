import { describe, expect, test } from "bun:test";
import { mkdtemp, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createTestDatabase } from "../support/db";

const entry = resolve(import.meta.dir, "../../apps/server/src/index.ts");

const complete = {
	DATABASE_URL: "postgres://postgres:scratch@127.0.0.1:55440/postgres",
	BETTER_AUTH_SECRET: "test-only-secret-test-only-secret-000",
	INTERNAL_PROXY_SECRET: "test-only-proxy-secret-test-only-000",
	PUBLIC_ORIGIN: "http://localhost:3001",
	CATALOG_MODE: "fixtures",
};

/** Starts the real server entry point with only the given variables. */
async function start(env: Record<string, string>) {
	const cwd = await mkdtemp(join(tmpdir(), "env-")); // no .env file to pick up
	const server = Bun.spawn([process.execPath, entry], {
		cwd,
		env: { PATH: process.env.PATH ?? "", PORT: "0", ...env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const killer = setTimeout(() => server.kill(), 15_000);
	const [stderr, code] = await Promise.all([new Response(server.stderr).text(), server.exited]);
	clearTimeout(killer);
	await rmdir(cwd);
	return { stderr, code };
}

describe("server start", () => {
	for (const name of Object.keys(complete)) {
		test(`a missing ${name} stops the server and names it`, async () => {
			const env: Record<string, string> = { ...complete };
			delete env[name];
			const { stderr, code } = await start(env);
			expect(code).not.toBe(0);
			expect(stderr).toContain(name);
		}, 30_000);
	}

	test("an empty value counts as missing and no value is printed", async () => {
		const { stderr, code } = await start({
			...complete,
			PUBLIC_ORIGIN: "",
			BETTER_AUTH_SECRET: "too-short-secret",
		});
		expect(code).not.toBe(0);
		expect(stderr).toContain("PUBLIC_ORIGIN");
		expect(stderr).toContain("BETTER_AUTH_SECRET");
		expect(stderr).not.toContain("too-short-secret");
	}, 30_000);

	test("production also requires TRUSTED_IP_HEADER", async () => {
		const { stderr, code } = await start({ ...complete, NODE_ENV: "production" });
		expect(code).not.toBe(0);
		expect(stderr).toContain("TRUSTED_IP_HEADER");
	}, 30_000);

	test("with every variable set the server starts and keeps running", async () => {
		const database = await createTestDatabase(); // the server migrates on start
		const server = Bun.spawn([process.execPath, entry], {
			cwd: tmpdir(),
			env: { PATH: process.env.PATH ?? "", PORT: "0", ...complete, DATABASE_URL: database.url },
			stdout: "pipe",
			stderr: "inherit",
		});
		const reader = server.stdout.getReader();
		const { value } = await reader.read();
		expect(new TextDecoder().decode(value)).toContain("listening");
		server.kill();
		await server.exited;
		await database.drop();
	}, 30_000);
});
