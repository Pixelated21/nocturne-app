/**
 * The real app on a throwaway database, plus routes that exist only in tests.
 *
 * `/api/__test/echo` proves WebSocket upgrades survive the dev proxy, and
 * `/api/auth/probe` that a write keeps its body and Origin through it.
 * A health request carrying `e2e_marker` and `e2e_barrier=N` cookies is held until
 * N such requests are in flight, then answered with its own marker. If two SSR
 * requests shared a QueryClient only one upstream call would be made and the
 * barrier would never fill.
 */
import { Elysia } from "elysia";

import { createApp } from "../apps/server/src/app";
import { compose } from "../apps/server/src/compose";
import { migrateDatabase } from "../packages/db/src/migrate";
import { parseServerEnv } from "../packages/env/src/server";
import { createTestDatabase } from "../tests/support/db";

let waiting: (() => void)[] = [];

const cookie = (request: Request, name: string) =>
	request.headers.get("cookie")?.match(new RegExp(`(?:^|; )${name}=([^;]+)`))?.[1];

const database = await createTestDatabase();
await migrateDatabase(database.url);
const env = parseServerEnv({ ...process.env, DATABASE_URL: database.url });
const { dependencies, db } = compose(env);

const app = createApp({
	...dependencies,
	version: "e2e",
	authHandler: async (request) =>
		new URL(request.url).pathname === "/api/auth/probe"
			? Response.json({ body: await request.text(), origin: request.headers.get("origin") })
			: dependencies.authHandler(request),
});

new Elysia()
	.onRequest(async ({ request }) => {
		if (new URL(request.url).pathname !== "/api/health") return;
		const marker = cookie(request, "e2e_marker");
		if (!marker) return;

		const released = new Promise<void>((release) => waiting.push(release));
		if (waiting.length >= Number(cookie(request, "e2e_barrier") ?? 1)) {
			for (const release of waiting) release();
			waiting = [];
		}
		await released;

		const leaked = ["authorization", "x-forwarded-for", "x-e2e-private"].filter((header) =>
			request.headers.has(header),
		);
		return Response.json({ ok: true, version: `${marker} leaked:${leaked.join(",") || "none"}` });
	})
	.use(app)
	.ws("/api/__test/echo", {
		message(ws, message) {
			ws.send(message);
		},
	})
	.listen(Number(process.env.PORT ?? 3000));

// The import worker, as index.ts runs it.
const worker = setInterval(() => void dependencies.imports.work().catch(console.error), 500);

process.once("SIGTERM", async () => {
	clearInterval(worker);
	await dependencies.imports.stop();
	await db.$client.end();
	await database.drop();
	process.exit(0);
});
