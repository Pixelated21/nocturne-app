import { Elysia, t } from "elysia";

import { type GetSession, publicRoute } from "../../http/auth-guard";
import { addressHeader } from "../../http/client-ip";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import type { Titles } from "./service";

const id = t.Integer({ minimum: 1, maximum: 2_000_000_000 });
const params = t.Object({
	type: t.Union([t.Literal("movie"), t.Literal("tv")]),
	tmdbId: id,
});

type Dependencies = {
	titles: Titles;
	limiter: Pick<Limiter, "consume">;
	getSession: GetSession;
	/** The signed-in user's watch region. */
	regionOf: (headers: Headers) => Promise<string | null>;
};

export function titleRoutes({ titles, limiter, regionOf }: Dependencies) {
	/** ARCHITECTURE.md section 9: 120 a minute per address. */
	const limit = async (request: Request) => {
		const result = await limiter.consume(
			`title-ip:${request.headers.get(addressHeader) ?? "unknown"}`,
			{
				window: 60,
				max: 120,
			},
		);
		if (!result.allowed) {
			throw new ApiError("RATE_LIMITED", "Too many requests. Wait a moment.", {
				retryAfter: result.retryAfter ?? 60,
			});
		}
	};

	return new Elysia({ prefix: "/api/catalog/titles", normalize: false })
		.get(
			"/:type/:tmdbId",
			async ({ request, params }) => {
				await limit(request);
				return titles.title(params.type, params.tmdbId);
			},
			{ ...publicRoute, params },
		)
		.get(
			"/:type/:tmdbId/providers",
			async ({ request, params, query }) => {
				await limit(request);
				const region = query.region ?? (await regionOf(request.headers)) ?? "US";
				return titles.providers(params.type, params.tmdbId, region);
			},
			{
				...publicRoute,
				params,
				query: t.Object(
					{ region: t.Optional(t.String({ pattern: "^[A-Z]{2}$" })) },
					{ additionalProperties: false },
				),
			},
		)
		.get(
			"/:type/:tmdbId/seasons/:season",
			async ({ request, params }) => {
				await limit(request);
				// Films have no seasons.
				if (params.type !== "tv") throw new ApiError("NOT_FOUND", "Not found.");
				return titles.season(params.tmdbId, params.season);
			},
			{
				...publicRoute,
				params: t.Object({
					...params.properties,
					season: t.Integer({ minimum: 0, maximum: 1000 }),
				}),
			},
		);
}
