import { Elysia, t } from "elysia";

import { type GetSession, sessionGuard } from "../../http/auth-guard";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import type { ProfileService } from "./service";

const profileBody = t.Object(
	{
		handle: t.Optional(t.String({ pattern: "^[A-Za-z0-9_]{3,20}$" })),
		preferredTypes: t.Optional(
			t.Array(t.Union([t.Literal("movie"), t.Literal("tv"), t.Literal("anime")]), {
				maxItems: 3,
				uniqueItems: true,
			}),
		),
		preferredGenres: t.Optional(
			t.Array(t.Integer({ minimum: 1, maximum: 100_000 }), { maxItems: 30, uniqueItems: true }),
		),
		region: t.Optional(t.String({ pattern: "^[A-Z]{2}$" })),
		activityVisibility: t.Optional(t.Union([t.Literal("friends"), t.Literal("private")])),
		onboarded: t.Optional(t.Literal(true)),
	},
	{ additionalProperties: false },
);

export type Profiles = Pick<ProfileService, "me" | "update" | "isHandleAvailable">;

/** One allowance per person for every way of asking whether a handle exists. */
export async function limitHandleChecks(limiter: Pick<Limiter, "consume">, userId: string) {
	const result = await limiter.consume(`handle-check:${userId}`, { window: 60, max: 60 });
	if (!result.allowed) {
		throw new ApiError("RATE_LIMITED", "Too many requests. Try again later.", {
			retryAfter: result.retryAfter ?? 60,
		});
	}
}

type Dependencies = { profiles: Profiles; limiter: Pick<Limiter, "consume">; getSession: GetSession };

export function profileRoutes({ profiles, limiter, getSession }: Dependencies) {
	return new Elysia({ prefix: "/api/me", normalize: false })
		.use(sessionGuard(getSession))
		.get("", ({ actor }) => profiles.me(actor), { session: "session" })
		.patch("/profile", async ({ actor, body }) => {
			// A refused handle says it is taken, so trying one counts as a check.
			if (body.handle !== undefined) await limitHandleChecks(limiter, actor.id);
			return profiles.update(actor, body);
		}, {
			session: "session",
			body: profileBody,
		})
		.get(
			"/handle-available",
			async ({ actor, query }) => {
				await limitHandleChecks(limiter, actor.id);
				return { available: await profiles.isHandleAvailable(actor.id, query.h) };
			},
			{
				session: "session",
				query: t.Object({ h: t.String({ minLength: 1, maxLength: 40 }) }),
			},
		);
}
