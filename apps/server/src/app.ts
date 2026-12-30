import { Elysia } from "elysia";

import { type GetSession, publicRoute } from "./http/auth-guard";
import { type ClientIp, createClientIp } from "./http/client-ip";
import { ApiError, describeForLog, errorEnvelope } from "./http/errors";
import type { Limiter } from "./http/rate-limit";
import { accountRoutes } from "./modules/account/routes";
import type { AccountService } from "./modules/account/service";
import { activityRoutes } from "./modules/activity/routes";
import type { ActivityService } from "./modules/activity/service";
import { catalogRoutes } from "./modules/catalog/routes";
import type { Catalog } from "./modules/catalog/types";
import { demoRoutes } from "./modules/demo/routes";
import type { DemoService } from "./modules/demo/service";
import { friendRoutes } from "./modules/friends/routes";
import { importRoutes } from "./modules/imports/routes";
import type { FriendsService } from "./modules/friends/service";
import type { ImportsService } from "./modules/imports/service";
import { listRoutes } from "./modules/lists/routes";
import type { ListsService } from "./modules/lists/service";
import { notificationRoutes } from "./modules/notifications/routes";
import type { NotificationsService } from "./modules/notifications/service";
import { partyRoutes } from "./modules/parties/routes";
import type { PartiesService } from "./modules/parties/service";
import { type Profiles, profileRoutes } from "./modules/profile/routes";
import { reviewRoutes } from "./modules/reviews/routes";
import type { ReviewsService } from "./modules/reviews/service";
import type { Ice } from "./realtime/ice";
import type { PartyHub } from "./realtime/party-hub";
import { maxFrameBytes } from "./realtime/protocol";
import { titleRoutes } from "./modules/titles/routes";
import type { Titles } from "./modules/titles/service";
import { trackingRoutes } from "./modules/tracking/routes";
import type { TrackingService } from "./modules/tracking/service";

export type AppDependencies = {
	version: string;
	catalog: Catalog;
	titles: Titles;
	tracking: TrackingService;
	reviews: ReviewsService;
	lists: ListsService;
	friends: FriendsService;
	activity: ActivityService;
	notifications: NotificationsService;
	imports: ImportsService;
	demo: DemoService;
	parties: PartiesService;
	room: PartyHub;
	ice: Ice;
	limiter: Pick<Limiter, "consume" | "refund">;
	publicOrigin: string;
	/** Defaults to local development: the socket address, no trusted header. */
	clientIp?: ClientIp;
	pingDatabase: () => Promise<void>;
	authHandler: (request: Request) => Promise<Response>;
	getSession: GetSession;
	profiles: Profiles;
	account: AccountService;
	log: (entry: Record<string, unknown>) => void;
};

const apiSecurityHeaders = {
	"cache-control": "private, no-store",
	"content-security-policy": "default-src 'none'; frame-ancestors 'none'",
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
};

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

/** Builds the API without listening, so tests can call it through `app.handle`. */
export function createApp({
	version,
	catalog,
	titles,
	tracking,
	reviews,
	lists,
	friends,
	activity,
	notifications,
	imports,
	demo,
	parties,
	room,
	ice,
	limiter,
	publicOrigin,
	clientIp = createClientIp({ secret: "", production: false }),
	pingDatabase,
	authHandler,
	getSession,
	profiles,
	account,
	log,
}: AppDependencies) {
	const requestIds = new WeakMap<Request, string>();
	const requestId = (request: Request) => {
		let id = requestIds.get(request);
		if (!id) {
			id = crypto.randomUUID();
			requestIds.set(request, id);
		}
		return id;
	};

	// `normalize: false`: unknown fields are refused, not silently dropped.
	return new Elysia({
		normalize: false,
		websocket: {
			maxPayloadLength: maxFrameBytes,
			// Bun pings on its own; a socket that answers nothing for this long goes.
			idleTimeout: 60,
			backpressureLimit: 1024 * 1024,
			closeOnBackpressureLimit: true,
		},
	})
		.onError(({ code, error, request, route, set, status }) => {
			const id = requestId(request);
			set.headers["x-request-id"] = id;
			// `status()` rather than a `Response` keeps Eden's success types clean.
			const fail = (failure: ApiError) => {
				const { retryAfter } = failure.details;
				if (retryAfter !== undefined) set.headers["retry-after"] = String(retryAfter);
				return status(failure.status, errorEnvelope(failure, id));
			};
			if (error instanceof ApiError) return fail(error);
			if (code === "NOT_FOUND") {
				return fail(new ApiError("NOT_FOUND", "Not found."));
			}
			if (code === "PARSE") {
				return fail(new ApiError("VALIDATION", "The request body is not valid."));
			}
			if (code === "VALIDATION") {
				const fields: Record<string, string> = {};
				for (const issue of error.all) {
					if (!("path" in issue)) continue;
					const name = issue.path.slice(1).replaceAll("/", ".") || "body";
					fields[name] ??= "This value is not valid.";
				}
				return fail(
					new ApiError("VALIDATION", "Check the highlighted fields.", {
						fields,
					}),
				);
			}
			// Text Postgres cannot hold (NUL, mostly) is bad input, not a fault here.
			const { cause } = error as { cause?: { code?: string } };
			if (cause?.code === "22021" || cause?.code === "22P05") {
				return fail(new ApiError("VALIDATION", "That text has characters that cannot be stored."));
			}
			// The route pattern, not the URL: paths can carry share tokens.
			log({
				level: "error",
				requestId: id,
				method: request.method,
				route,
				error: describeForLog(error),
			});
			return fail(new ApiError("INTERNAL", "Something went wrong."));
		})
		.onRequest(({ request, set, server }) => {
			set.headers["x-request-id"] = requestId(request);
			// Every API answer can be personal, and none of it is a document to render.
			Object.assign(set.headers, apiSecurityHeaders);
			clientIp.apply(request, server?.requestIP(request)?.address);
			// CSRF: together with SameSite=Lax, a write must come from our own pages.
			if (!safeMethods.has(request.method) && request.headers.get("origin") !== publicOrigin) {
				throw new ApiError("FORBIDDEN", "This request did not come from Nocturne.");
			}
		})
		.get("/api/health", () => ({ ok: true, version }), publicRoute)
		.get(
			"/api/ready",
			async ({ request, status }) => {
				const down = () => status(503, { ok: false, version, catalog: catalog.state });
				// A proxy that stops sending the address would put everyone in one limit.
				if (clientIp.isMissing(request)) {
					log({ level: "error", check: "client-address" });
					return down();
				}
				try {
					await pingDatabase();
				} catch (error) {
					log({
						level: "error",
						check: "database",
						error: describeForLog(error),
					});
					return down();
				}
				return { ok: true, version, catalog: catalog.state };
			},
			publicRoute,
		)
		.all("/api/auth/*", ({ request }) => authHandler(request), {
			...publicRoute,
			parse: "none",
		})
		.use(profileRoutes({ profiles, limiter, getSession }))
		.use(accountRoutes({ account, getSession }))
		.use(catalogRoutes({ catalog, limiter, getSession }))
		.use(trackingRoutes({ tracking, limiter, getSession }))
		.use(reviewRoutes({ reviews, limiter, getSession }))
		.use(listRoutes({ lists, limiter, getSession }))
		.use(friendRoutes({ friends, limiter, getSession }))
		.use(activityRoutes({ activity, getSession }))
		.use(notificationRoutes({ notifications, getSession }))
		.use(importRoutes({ imports, limiter, getSession }))
		.use(demoRoutes({ demo, limiter, getSession }))
		.use(partyRoutes({ parties, limiter, getSession, room, publicOrigin, ice }))
		.use(
			titleRoutes({
				titles,
				limiter,
				getSession,
				regionOf: async (headers) => {
					const session = headers.has("cookie") ? await getSession(headers) : null;
					return session ? (await profiles.me(session.user)).profile.region : null;
				},
			}),
		);
}

export type App = ReturnType<typeof createApp>;
