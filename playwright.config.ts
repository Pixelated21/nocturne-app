import { defineConfig, devices } from "@playwright/test";

import { ports, stack } from "./e2e/ports";

const api = `http://127.0.0.1:${ports.api}`;

/** Never reuse a server: a stale one would test old code. */
const server = (command: string, port: number, path: string, env: Record<string, string>) => ({
	command,
	url: `http://localhost:${port}${path}`,
	env,
	reuseExistingServer: false,
	timeout: 120_000,
	// Lets the API servers drop their throwaway databases.
	gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5000 },
});

export default defineConfig({
	testDir: "./e2e",
	// Against a deployed site: playwright.live.config.ts.
	testIgnore: "live/**",
	outputDir: "./test-results",
	forbidOnly: !!process.env.CI,
	// The SSR barrier and the shared test API need one worker.
	workers: 1,
	reporter: "line",
	// The stage art settles over 24 s; specs that wait for animations would wait that long.
	use: { contextOptions: { reducedMotion: "reduce" } },
	projects: [
		{
			name: "desktop",
			use: {
				...devices["Desktop Chrome"],
				viewport: { width: 1440, height: 900 },
			},
		},
		{
			name: "phone",
			use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } },
		},
	],
	// The stack is already running: see e2e/stack/run.ts.
	webServer: stack ? [] : [
		server("bun e2e/test-api.ts", ports.api, "/api/health", {
			PORT: String(ports.api),
			// e2e/test-api.ts replaces this with its own throwaway database.
			DATABASE_URL: "unset",
			BETTER_AUTH_SECRET: "test-only-secret-test-only-secret-000",
			INTERNAL_PROXY_SECRET: "test-only-proxy-secret-test-only-000",
			PUBLIC_ORIGIN: `http://localhost:${ports.devWeb}`,
			CATALOG_MODE: "fixtures",
			TRUSTED_IP_HEADER: "x-real-ip",
		}),
		server(
			`cd apps/web && bun run dev --port ${ports.devWeb} --strictPort`,
			ports.devWeb,
			"/health",
			{
				INTERNAL_API_URL: api,
				API_PROXY_TARGET: api,
				PUBLIC_ORIGIN: `http://localhost:${ports.devWeb}`,
				INTERNAL_PROXY_SECRET: "test-only-proxy-secret-test-only-000",
			},
		),
		server("node apps/web/.output/server/index.mjs", ports.builtWeb, "/health", {
			PORT: String(ports.builtWeb),
			INTERNAL_API_URL: api,
			PUBLIC_ORIGIN: `http://localhost:${ports.builtWeb}`,
			INTERNAL_PROXY_SECRET: "test-only-proxy-secret-test-only-000",
		}),
		server("bun e2e/catalog-api.ts", ports.catalogApi, "/api/health", {
			PORT: String(ports.catalogApi),
			DATABASE_URL: "unset",
			BETTER_AUTH_SECRET: "test-only-secret-test-only-secret-000",
			INTERNAL_PROXY_SECRET: "test-only-proxy-secret-test-only-000",
			PUBLIC_ORIGIN: `http://localhost:${ports.builtWeb}`,
			CATALOG_MODE: "live",
			TRUSTED_IP_HEADER: "x-real-ip",
		}),
		server("node apps/web/.output/server/index.mjs", ports.liveWeb, "/health", {
			PORT: String(ports.liveWeb),
			INTERNAL_API_URL: `http://127.0.0.1:${ports.catalogApi}`,
			PUBLIC_ORIGIN: `http://localhost:${ports.liveWeb}`,
			INTERNAL_PROXY_SECRET: "test-only-proxy-secret-test-only-000",
		}),
		server("bun e2e/built-server.ts", ports.builtServer, "/api/health", {
			PORT: String(ports.builtServer),
			NODE_ENV: "production",
			BETTER_AUTH_SECRET: "test-only-secret-test-only-secret-000",
			INTERNAL_PROXY_SECRET: "test-only-proxy-secret-test-only-000",
			PUBLIC_ORIGIN: `http://localhost:${ports.builtWeb}`,
			CATALOG_MODE: "fixtures",
			TRUSTED_IP_HEADER: "x-real-ip",
			GIT_SHA: "e2e-built",
		}),
	],
});
