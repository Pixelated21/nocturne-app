import { migrateDatabase } from "@nocturne/db/migrate";
import { parseServerEnv } from "@nocturne/env/server";

import { createApp } from "./app";
import { compose } from "./compose";
import { describeForLog } from "./http/errors";

const env = parseServerEnv(process.env);

await migrateDatabase(env.DATABASE_URL);
const { dependencies, db, limiter, log } = compose(env);

const server = createApp(dependencies).listen({
	port: env.PORT,
	// The import upload (5 MB) is the largest body the API accepts. The route
	// enforces that; this is room above it, so the refusal is ours.
	maxRequestBodySize: 8 * 1024 * 1024,
});

await dependencies.room.restore();

console.log(`Server listening on port ${server.server?.port}`);

setInterval(() => {
	limiter
		.sweep()
		.catch((error) => log({ level: "error", job: "sweep", error: describeForLog(error) }));
}, 3_600_000).unref();

// TMDB rows may not outlive six months, so this runs at start and then daily.
const retain = () =>
	Promise.all(
		[dependencies.titles, dependencies.notifications, dependencies.imports].map((job) =>
			job
				.retain()
				.catch((error) => log({ level: "error", job: "retention", error: describeForLog(error) })),
		),
	);
void retain();
setInterval(retain, 86_400_000).unref();

// Run-out demo sandboxes, at start and then every ten minutes.
const expireDemos = () =>
	dependencies.demo
		.retain()
		.catch((error) => log({ level: "error", job: "demo-expiry", error: describeForLog(error) }));
void expireDemos();
setInterval(expireDemos, 600_000).unref();

// Parties past their life end, and week-old ones go, on the same beat.
const expireParties = () =>
	dependencies.parties
		.retain()
		.catch((error) => log({ level: "error", job: "party-expiry", error: describeForLog(error) }));
void expireParties();
setInterval(expireParties, 600_000).unref();

// The import worker. A call while it is busy joins the run in progress.
setInterval(() => {
	dependencies.imports
		.work()
		.catch((error) => log({ level: "error", job: "import", error: describeForLog(error) }));
}, 1000).unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, async () => {
		dependencies.room.shutdown();
		await server.stop();
		await dependencies.imports.stop();
		await db.$client.end();
		process.exit(0);
	});
}
