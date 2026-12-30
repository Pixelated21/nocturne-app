import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { createTestDatabase } from "./db";

const entry = resolve(import.meta.dir, "../../apps/server/src/index.ts");
export const origin = "http://localhost:3001";
export const proxySecret = "test-only-proxy-secret-test-only-000";

export const serverEnv = (databaseUrl: string, extra: Record<string, string> = {}) => ({
	PATH: process.env.PATH ?? "",
	PORT: "0",
	DATABASE_URL: databaseUrl,
	BETTER_AUTH_SECRET: "test-only-secret-test-only-secret-000",
	INTERNAL_PROXY_SECRET: proxySecret,
	PUBLIC_ORIGIN: origin,
	CATALOG_MODE: "fixtures",
	...extra,
});

/** Spawns the real server entry point and resolves once it listens. */
export async function spawnServer(env: Record<string, string>) {
	const child = Bun.spawn([process.execPath, entry], {
		cwd: tmpdir(),
		env,
		stdout: "pipe",
		stderr: "inherit",
	});
	const reader = child.stdout.getReader();
	let output = "";
	while (!/listening on port (\d+)/.test(output)) {
		const { value, done } = await reader.read();
		if (done) throw new Error(`server exited before listening: ${output}`);
		output += new TextDecoder().decode(value);
	}
	const url = `http://127.0.0.1:${/listening on port (\d+)/.exec(output)?.[1]}`;
	return {
		url,
		/** No chance to clean up, as when the machine or the container dies. */
		async kill() {
			child.kill("SIGKILL");
			await child.exited;
		},
		async stop() {
			child.kill();
			await child.exited;
		},
	};
}

type Options = { method?: string; body?: unknown; headers?: Record<string, string> };

/** A server on its own fresh database, as it runs in production. */
export async function startStack(extra: Record<string, string> = {}) {
	const database = await createTestDatabase();
	const server = await spawnServer(
		serverEnv(database.url, {
			NODE_ENV: "production",
			TRUSTED_IP_HEADER: "x-real-ip",
			...extra,
		}),
	);
	const call = (path: string, { method, body, headers }: Options = {}) =>
		fetch(`${server.url}${path}`, {
			method: method ?? (body === undefined ? "GET" : "POST"),
			headers: {
				origin,
				...(body !== undefined && { "content-type": "application/json" }),
				...headers,
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			redirect: "manual",
		});
	return {
		database,
		call,
		url: server.url,
		async stop() {
			await server.stop();
			await database.drop();
		},
	};
}

export const cookieOf = (response: Response) =>
	response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
