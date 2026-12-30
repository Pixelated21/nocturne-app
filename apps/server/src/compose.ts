import { createAuth } from "@nocturne/auth";
import { createDatabasePing, createDb } from "@nocturne/db";
import type { parseServerEnv } from "@nocturne/env/server";

import type { AppDependencies } from "./app";
import { createClientIp } from "./http/client-ip";
import { describeForLog } from "./http/errors";
import { createLimiter } from "./http/rate-limit";
import { createAccount } from "./modules/account/service";
import { createActivity } from "./modules/activity/service";
import { createAuthHandler } from "./modules/auth/handler";
import { createCatalog } from "./modules/catalog/catalog";
import { createDemo } from "./modules/demo/service";
import { createFriends } from "./modules/friends/service";
import { catalogMatcher } from "./modules/imports/matcher";
import { createImports } from "./modules/imports/service";
import { createLists } from "./modules/lists/service";
import { createNotifications } from "./modules/notifications/service";
import { createParties } from "./modules/parties/service";
import { createProfileService } from "./modules/profile/service";
import { createReviews } from "./modules/reviews/service";
import { createTitles } from "./modules/titles/service";
import { createTracking } from "./modules/tracking/service";
import { createIce, type Relay } from "./realtime/ice";
import { createPartyHub, type PartyHub } from "./realtime/party-hub";

/** Wires the real services from the environment. Migrate first. */
export function compose(
	env: ReturnType<typeof parseServerEnv>,
	options: { room?: { recheckMs?: number; hostAwayMs?: number }; relay?: Relay } = {},
) {
	if (env.TURN_ENABLED && !options.relay) {
		throw new Error("TURN_ENABLED is true but this build has no relay client. Set it to false.");
	}
	const log = (entry: Record<string, unknown>) => console.error(JSON.stringify(entry));
	const db = createDb(env.DATABASE_URL, (error) =>
		log({ level: "error", check: "database", message: error.message }),
	);
	const limiter = createLimiter(db);
	const profiles = createProfileService(db);
	const auth = createAuth({
		db,
		secret: env.BETTER_AUTH_SECRET,
		origin: env.PUBLIC_ORIGIN,
		consume: limiter.consume,
		onUserCreated: async (userId) => {
			// A failure here is repaired by the next request; sign-up still succeeds.
			await profiles.ensure(userId).catch((error) =>
				log({
					level: "error",
					check: "profile",
					error: describeForLog(error),
				}),
			);
		},
		// Better Auth's own errors can quote queries: scrub them like ours.
		log: (level, message) => log({ level, source: "auth", error: describeForLog(message) }),
	});
	const getSession = (headers: Headers) => auth.api.getSession({ headers });

	const catalog = createCatalog({
		mode: env.CATALOG_MODE,
		apiKey: env.TMDB_API_KEY,
		apiUrl: env.TMDB_API_URL,
		timeoutMs: env.TMDB_TIMEOUT_MS,
		log,
	});

	const titles = createTitles({ db, source: catalog.details, log });

	const demo = createDemo({
		db,
		titles,
		startSession: async (userId) => {
			const { headers } = await auth.api.createDemoSession({ body: { userId }, returnHeaders: true });
			return headers.getSetCookie();
		},
	});

	const parties = createParties({ db, live: (): PartyHub => room });
	const room: PartyHub = createPartyHub({
		...options.room,
		store: parties.room(async (headers) => (await getSession(headers))?.user.id ?? null),
		log: (error) => log({ level: "error", source: "party-room", error: describeForLog(error) }),
	});
	const ice = createIce({
		relay: env.TURN_ENABLED ? options.relay : undefined,
		log: (error) => log({ level: "error", source: "relay", error: describeForLog(error) }),
	});
	ice.start();
	const account = createAccount({
		db,
		limiter,
		live: () => room,
		currentSession: async (headers) => (await auth.api.getSession({ headers }))?.session.id ?? null,
		checkPassword: (headers, password) =>
			auth.api.verifyPassword({ body: { password }, headers }).then(
				() => true,
				(error) => {
					if (error?.body?.code === "INVALID_PASSWORD") return false;
					throw error;
				},
			),
		expiredCookies: async () => {
			// Signing out with no session ends nothing and answers with the expired cookies.
			const { headers } = await auth.api.signOut({ headers: new Headers(), returnHeaders: true });
			return headers.getSetCookie();
		},
	});
	const authHandler = createAuthHandler({
		handler: auth.handler,
		limiter,
		getSession,
		isDemo: demo.isDemo,
	});

	const dependencies: AppDependencies = {
		version: env.GIT_SHA,
		catalog,
		titles,
		tracking: createTracking({ db, titles }),
		reviews: createReviews({ db }),
		lists: createLists({ db }),
		friends: createFriends({ db, onBlock: (hostId, userId) => parties.removeBlocked(hostId, userId) }),
		activity: createActivity({ db }),
		notifications: createNotifications({ db }),
		imports: createImports({ db, match: catalogMatcher({ catalog, titles }), titles, log }),
		demo,
		parties,
		room,
		ice,
		limiter,
		publicOrigin: new URL(env.PUBLIC_ORIGIN).origin,
		clientIp: createClientIp({
			trustedHeader: env.TRUSTED_IP_HEADER,
			secret: env.INTERNAL_PROXY_SECRET,
			production: env.NODE_ENV === "production",
		}),
		pingDatabase: createDatabasePing(db),
		// Signing out or changing a password ends sessions: their sockets go now,
		// not at the next check.
		authHandler: async (request) => {
			const response = await authHandler(request);
			if (request.method === "POST" && /\/(sign-out|change-password)$/.test(new URL(request.url).pathname)) {
				void room.recheck();
			}
			return response;
		},
		getSession,
		profiles,
		account,
		log,
	};
	return { dependencies, db, limiter, log };
}
