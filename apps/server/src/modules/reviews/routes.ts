import { Elysia, t } from "elysia";

import { type GetSession, publicRoute, sessionGuard } from "../../http/auth-guard";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import type { ReviewsService } from "./service";

const params = t.Object({ titleId: t.String({ minLength: 1, maxLength: 64 }) });

type Dependencies = {
	reviews: ReviewsService;
	limiter: Pick<Limiter, "consume">;
	getSession: GetSession;
};

export function reviewRoutes({ reviews, limiter, getSession }: Dependencies) {
	/** ARCHITECTURE.md section 9: reviews, lists and shares, 30 an hour per user. */
	const limit = async (userId: string) => {
		const result = await limiter.consume(`publish:${userId}`, { window: 3600, max: 30 });
		if (!result.allowed) {
			throw new ApiError("RATE_LIMITED", "Too many changes. Try again later.", {
				retryAfter: result.retryAfter ?? 3600,
			});
		}
	};

	return new Elysia({ prefix: "/api", normalize: false })
		.use(sessionGuard(getSession))
		.get(
			"/titles/:titleId/reviews",
			async ({ request, params, query }) => {
				const session = request.headers.has("cookie") ? await getSession(request.headers) : null;
				return reviews.list(session?.user.id ?? null, params.titleId, query);
			},
			{
				...publicRoute,
				params,
				query: t.Object(
					{
						cursor: t.Optional(t.String({ pattern: "^[0-9]{1,15}_[A-Za-z0-9-]{1,64}$" })),
						limit: t.Optional(t.Integer({ minimum: 1, maximum: 50 })),
					},
					{ additionalProperties: false },
				),
			},
		)
		.put(
			"/titles/:titleId/review",
			async ({ actor, params, body }) => {
				await limit(actor.id);
				return reviews.save(actor.id, params.titleId, body);
			},
			{
				session: "session",
				params,
				body: t.Object(
					{
						body: t.String({ minLength: 1, maxLength: 5000 }),
						containsSpoilers: t.Boolean(),
					},
					{ additionalProperties: false },
				),
			},
		)
		.delete(
			"/titles/:titleId/review",
			async ({ actor, params }) => {
				await limit(actor.id);
				return reviews.remove(actor.id, params.titleId);
			},
			{ session: "session", params },
		);
}
