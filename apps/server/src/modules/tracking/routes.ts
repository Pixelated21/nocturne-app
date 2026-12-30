import { Elysia, t } from "elysia";

import { type GetSession, sessionGuard } from "../../http/auth-guard";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import type { TrackingService } from "./service";

const params = t.Object({ titleId: t.String({ minLength: 1, maxLength: 64 }) });

// Literals are written out: a mapped union types as `never` in the Treaty client.
const status = t.Union([
	t.Literal("want"),
	t.Literal("watching"),
	t.Literal("completed"),
	t.Literal("on_hold"),
	t.Literal("dropped"),
]);
const type = t.Union([t.Literal("movie"), t.Literal("tv"), t.Literal("anime")]);

const trackingBody = t.Object(
	{
		status: t.Optional(status),
		rating: t.Optional(t.Union([t.Integer({ minimum: 1, maximum: 10 }), t.Null()])),
		notes: t.Optional(t.Union([t.String({ maxLength: 2000 }), t.Null()])),
		/** "Add this": a title already in the library is left exactly as it is. */
		ifNew: t.Optional(t.Literal(true)),
	},
	{ additionalProperties: false, minProperties: 1 },
);

const season = t.Integer({ minimum: 0, maximum: 1000 });
const episode = t.Integer({ minimum: 0, maximum: 100_000 });
const episodeBody = t.Union([
	t.Object(
		{
			season,
			episodes: t.Array(episode, { minItems: 1, maxItems: 2000 }),
			watched: t.Boolean(),
		},
		{ additionalProperties: false },
	),
	t.Object(
		{ upTo: t.Object({ season, episode }, { additionalProperties: false }) },
		{ additionalProperties: false },
	),
]);

type Dependencies = {
	tracking: TrackingService;
	limiter: Pick<Limiter, "consume">;
	getSession: GetSession;
};

export function trackingRoutes({ tracking, limiter, getSession }: Dependencies) {
	/** ARCHITECTURE.md section 9: 120 writes a minute per user. */
	const limit = async (userId: string) => {
		const result = await limiter.consume(`tracking:${userId}`, { window: 60, max: 120 });
		if (!result.allowed) {
			throw new ApiError("RATE_LIMITED", "Too many changes. Wait a moment.", {
				retryAfter: result.retryAfter ?? 60,
			});
		}
	};

	return new Elysia({ prefix: "/api", normalize: false })
		.use(sessionGuard(getSession))
		.get("/tracking/:titleId", ({ actor, params }) => tracking.get(actor.id, params.titleId), {
			session: "session",
			params,
		})
		.put(
			"/tracking/:titleId",
			async ({ actor, params, body }) => {
				await limit(actor.id);
				return tracking.set(actor.id, params.titleId, body);
			},
			{ session: "session", params, body: trackingBody },
		)
		.delete(
			"/tracking/:titleId",
			async ({ actor, params }) => {
				await limit(actor.id);
				return tracking.remove(actor.id, params.titleId);
			},
			{ session: "session", params },
		)
		.put(
			"/tracking/:titleId/episodes",
			async ({ actor, params, body }) => {
				await limit(actor.id);
				return tracking.episodes(actor.id, params.titleId, body);
			},
			{ session: "session", params, body: episodeBody },
		)
		.get(
			"/library",
			({ actor, query: { cursor, ...query } }) =>
				tracking.library(actor.id, {
					...query,
					offset: cursor ? Number(cursor.slice(1)) : 0,
				}),
			{
				session: "session",
				query: t.Object(
					{
						status: t.Optional(status),
						type: t.Optional(type),
						sort: t.Optional(
							t.Union([
								t.Literal("updated"),
								t.Literal("name"),
								t.Literal("rating"),
								t.Literal("released"),
							]),
						),
						cursor: t.Optional(t.String({ pattern: "^o[0-9]{1,6}$" })),
						limit: t.Optional(t.Integer({ minimum: 1, maximum: 50 })),
					},
					{ additionalProperties: false },
				),
			},
		)
		.get("/library/counts", ({ actor, query }) => tracking.counts(actor.id, query.type), {
			session: "session",
			query: t.Object({ type: t.Optional(type) }, { additionalProperties: false }),
		})
		.get("/library/continue", ({ actor }) => tracking.continueWatching(actor.id), {
			session: "session",
		});
}
