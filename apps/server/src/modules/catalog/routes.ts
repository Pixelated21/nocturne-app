import { Elysia, t } from "elysia";

import { type GetSession, publicRoute } from "../../http/auth-guard";
import { addressHeader } from "../../http/client-ip";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import type { Catalog } from "./types";

const type = t.Union([t.Literal("movie"), t.Literal("tv"), t.Literal("anime")]);
const page = t.Optional(t.Integer({ minimum: 1, maximum: 500 }));

type Dependencies = {
	catalog: Catalog;
	limiter: Pick<Limiter, "consume">;
	getSession: GetSession;
};

export function catalogRoutes({ catalog, limiter, getSession }: Dependencies) {
	/** ARCHITECTURE.md section 9: 60 a minute per address, 120 per signed-in user. */
	const limit = async (request: Request) => {
		const session = request.headers.has("cookie") ? await getSession(request.headers) : null;
		const result = session
			? await limiter.consume(`catalog-user:${session.user.id}`, { window: 60, max: 120 })
			: await limiter.consume(`catalog-ip:${request.headers.get(addressHeader) ?? "unknown"}`, {
					window: 60,
					max: 60,
				});
		if (!result.allowed) {
			throw new ApiError("RATE_LIMITED", "Too many requests. Wait a moment.", {
				retryAfter: result.retryAfter ?? 60,
			});
		}
	};

	return new Elysia({ prefix: "/api/catalog", normalize: false })
		.get(
			"/trending",
			async ({ request, query }) => {
				await limit(request);
				return catalog.trending(query.type);
			},
			{ ...publicRoute, query: t.Object({ type }, { additionalProperties: false }) },
		)
		.get(
			"/browse",
			async ({ request, query }) => {
				await limit(request);
				return catalog.browse({ ...query, sort: query.sort ?? "popular", page: query.page ?? 1 });
			},
			{
				...publicRoute,
				query: t.Object(
					{
						type,
						genre: t.Optional(t.Integer({ minimum: 1, maximum: 100_000 })),
						year: t.Optional(t.Integer({ minimum: 1900, maximum: 2100 })),
						sort: t.Optional(
							t.Union([t.Literal("popular"), t.Literal("newest"), t.Literal("rating")]),
						),
						page,
					},
					{ additionalProperties: false },
				),
			},
		)
		.get(
			"/search",
			async ({ request, query }) => {
				const q = query.q.trim();
				if (q.length < 2) {
					throw new ApiError("VALIDATION", "Type at least 2 characters.", {
						fields: { q: "Type at least 2 characters." },
					});
				}
				await limit(request);
				return catalog.search({ q, type: query.type ?? "all", page: query.page ?? 1 });
			},
			{
				...publicRoute,
				query: t.Object(
					{
						q: t.String({ maxLength: 100 }),
						type: t.Optional(t.Union([t.Literal("all"), type])),
						page,
					},
					{ additionalProperties: false },
				),
			},
		);
}
