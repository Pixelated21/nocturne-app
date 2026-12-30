import { expect, test } from "bun:test";

import { createApp } from "../../apps/server/src/app";
import { createActivity } from "../../apps/server/src/modules/activity/service";
import { createImports } from "../../apps/server/src/modules/imports/service";
import { createNotifications } from "../../apps/server/src/modules/notifications/service";
import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { createDatabasePing, createDb } from "../../packages/db/src/index";
import { createTestDatabase } from "../support/db";

test("ready runs a query on a fresh database and turns 503 once it is gone", async () => {
	const database = await createTestDatabase();
	const db = createDb(database.url);
	const app = createApp({
		account: {} as never,
		version: "it",
		catalog: createCatalog({ mode: "fixtures", log: () => {} }),
		titles: {} as never,
		tracking: {} as never,
		reviews: {} as never,
		lists: {} as never,
		friends: {} as never,
		activity: createActivity({ db }),
		notifications: createNotifications({ db }),
		imports: createImports({ db, match: async () => Promise.reject(new Error("unused")), titles: {} as never, log: () => {} }),
		demo: {} as never,
		parties: {} as never,
		room: {} as never,
		ice: {} as never,
		limiter: { consume: async () => ({ allowed: true, retryAfter: null }), refund: async () => {} },
		publicOrigin: "http://localhost:3001",
		getSession: async () => null,
		profiles: {
			me: async () => Promise.reject(new Error("unused")),
			update: async () => Promise.reject(new Error("unused")),
			isHandleAvailable: async () => false,
		},
		pingDatabase: createDatabasePing(db),
		authHandler: async () => new Response(),
		log: () => {},
	});
	const ready = () => app.handle(new Request("http://localhost/api/ready"));

	try {
		const up = await ready();
		expect(up.status).toBe(200);
		expect(await up.json()).toEqual({
			ok: true,
			version: "it",
			catalog: "fixtures",
		});
	} finally {
		await database.drop();
	}

	expect((await ready()).status).toBe(503);
	await db.$client.end();
});
