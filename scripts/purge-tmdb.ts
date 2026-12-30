#!/usr/bin/env bun
/**
 * Removes everything that came from TMDB, for the end of the licence
 * (ARCHITECTURE.md section 6.1). Tracking survives as "Details unavailable".
 * Run it with the server stopped or without a TMDB key:
 *   DATABASE_URL=... bun scripts/purge-tmdb.ts --yes
 */
import { liveTitles } from "../apps/server/src/modules/titles/live";
import { createTitles } from "../apps/server/src/modules/titles/service";
import { createDb } from "../packages/db/src/index";

const url = process.env.DATABASE_URL;
if (!url || !process.argv.includes("--yes")) {
	console.error("This deletes all stored TMDB data. Set DATABASE_URL and pass --yes.");
	process.exit(1);
}
const db = createDb(url);
// Purging only deletes and clears: it never calls TMDB.
const source = liveTitles(() => Promise.reject(new Error("no upstream during a purge")));
const result = await createTitles({
	db,
	source,
	log: (entry) => console.error(entry),
}).purgeAll();
console.log(`Cleared ${result.cleared} tracked titles, deleted ${result.deleted} others.`);
await db.$client.end();
