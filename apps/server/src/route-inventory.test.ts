import { describe, expect, test } from "bun:test";

import { type AppDependencies, createApp } from "./app";
import { routesWithoutAccess } from "./http/auth-guard";
import { createCatalog } from "./modules/catalog/catalog";

const unused = async () => Promise.reject(new Error("unused"));
const stubs: AppDependencies = {
	version: "test",
	catalog: createCatalog({ mode: "fixtures", log: () => {} }),
	titles: {
		source: "fixture",
		title: unused,
		season: unused,
		providers: unused,
		settled: unused,
		retain: unused,
		purgeAll: unused,
	},
	tracking: {
		get: unused,
		set: unused,
		episodes: unused,
		remove: unused,
		library: unused,
		counts: unused,
		continueWatching: unused,
	},
	reviews: { list: unused, save: unused, remove: unused },
	lists: {
		get: unused,
		all: unused,
		create: unused,
		update: unused,
		remove: unused,
		addItem: unused,
		removeItem: unused,
		reorder: unused,
		share: unused,
		unshare: unused,
		shared: unused,
	},
	friends: {
		search: unused,
		person: unused,
		friends: unused,
		requests: unused,
		request: unused,
		accept: unused,
		dismiss: unused,
		unfriend: unused,
		block: unused,
		unblock: unused,
	},
	activity: { list: unused },
	room: {} as never,
	ice: {} as never,
	parties: {
		list: unused,
		create: unused,
		join: unused,
		get: unused,
		update: unused,
		start: unused,
		end: unused,
		rotateCode: unused,
		leave: unused,
		remove: unused,
		removeBlocked: unused,
		invite: unused,
		retain: unused,
		room: unused as never,
		admit: unused,
		mute: unused,
		relayAccess: unused,
	},
	notifications: { list: unused, markRead: unused, retain: unused },
	demo: { create: unused, retain: unused, isDemo: unused, isLive: unused },
	imports: {
		source: "fixture",
		assertMayUpload: unused,
		read: unused,
		create: unused,
		get: unused,
		items: unused,
		latest: unused,
		choose: unused,
		apply: unused,
		cancel: unused,
		work: unused,
		stop: unused,
		retain: unused,
	},
	limiter: { consume: async () => ({ allowed: true, retryAfter: null }), refund: async () => {} },
	publicOrigin: "http://localhost:3001",
	pingDatabase: async () => {},
	authHandler: async () => new Response(),
	getSession: async () => null,
	profiles: { me: unused, update: unused, isHandleAvailable: unused },
	account: { sessions: unused, revoke: unused, revokeOthers: unused, remove: unused },
	log: () => {},
};

describe("S02.7 route inventory", () => {
	test("every route declares an access level", () => {
		const app = createApp(stubs);
		expect(app.routes.length).toBeGreaterThan(5);
		expect(routesWithoutAccess(app)).toEqual([]);
	});

	test("a route without an access level fails the inventory test", () => {
		const app = createApp(stubs);
		app.get("/api/__test/unguarded", () => "ok");
		expect(routesWithoutAccess(app)).toEqual(["GET /api/__test/unguarded"]);
	});

	test("every non-public route refuses a visitor", async () => {
		const app = createApp(stubs);
		const guarded = app.routes.filter((route) => route.hooks?.detail?.access !== "public");
		expect(guarded.length).toBeGreaterThan(0);
		// A socket only upgrades on a listening server, so each one names the test
		// that proves a visitor is refused: party-room.test.ts, S16.2.
		expect(guarded.filter((route) => route.method === "WS").map((route) => route.path)).toEqual([
			"/api/parties/:id/ws",
		]);
		for (const { method, path } of guarded.filter((route) => route.method !== "WS")) {
			const response = await app.handle(
				new Request(`http://localhost${path}?h=abc`, {
					method,
					headers: {
						origin: stubs.publicOrigin,
						"content-type": "application/json",
					},
					body: method === "GET" ? undefined : "{}",
				}),
			);
			expect({ path, status: response.status }).toEqual({ path, status: 401 });
		}
	});
});
