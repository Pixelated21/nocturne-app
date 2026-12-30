/**
 * Start command of the rendered design gate: the dev web server with the test API behind it,
 * so real routes render as they do in the app. The API uses a throwaway database (see test-api.ts).
 */
import { ports } from "./ports";

const origin = `http://localhost:${ports.devWeb}`;
const api = `http://127.0.0.1:${ports.api}`;

const env = {
	...process.env,
	PORT: String(ports.api),
	// test-api.ts replaces this with its own throwaway database.
	DATABASE_URL: "unset",
	BETTER_AUTH_SECRET: "test-only-secret-test-only-secret-000",
	INTERNAL_PROXY_SECRET: "test-only-proxy-secret-test-only-000",
	PUBLIC_ORIGIN: origin,
	CATALOG_MODE: "fixtures",
	TRUSTED_IP_HEADER: "x-real-ip",
	INTERNAL_API_URL: api,
	API_PROXY_TARGET: api,
};

const options = { env, stdout: "inherit", stderr: "inherit" } as const;
const children = [
	Bun.spawn(["bun", "e2e/test-api.ts"], options),
	Bun.spawn(["bun", "run", "dev", "--port", String(ports.devWeb), "--strictPort"], {
		...options,
		cwd: "apps/web",
		env: { ...env, PORT: String(ports.devWeb) },
	}),
];

process.once("SIGTERM", async () => {
	for (const child of children) child.kill("SIGTERM");
	await Promise.all(children.map((child) => child.exited));
	process.exit(0);
});
