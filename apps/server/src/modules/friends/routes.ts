import { Elysia, t } from "elysia";

import { type GetSession, sessionGuard } from "../../http/auth-guard";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import { limitHandleChecks } from "../profile/routes";
import type { FriendsService } from "./service";

const userId = t.String({ minLength: 1, maxLength: 64 });
const params = t.Object({ userId });
/** A handle, with or without its @. */
const handle = t.String({ minLength: 1, maxLength: 21 });

type Dependencies = {
	friends: FriendsService;
	limiter: Pick<Limiter, "consume">;
	getSession: GetSession;
};

export function friendRoutes({ friends, limiter, getSession }: Dependencies) {
	/** ARCHITECTURE.md section 9. */
	const limit = async (key: string, window: number, max: number) => {
		const result = await limiter.consume(key, { window, max });
		if (!result.allowed) {
			throw new ApiError("RATE_LIMITED", "Too many requests. Try again later.", {
				retryAfter: result.retryAfter ?? window,
			});
		}
	};
	const session = "session" as const;

	return new Elysia({ prefix: "/api", normalize: false })
		.use(sessionGuard(getSession))
		.get(
			"/people/search",
			async ({ actor, query }) => {
				await limit(`people:${actor.id}`, 60, 30);
				return friends.search(actor.id, query.q);
			},
			{
				session,
				query: t.Object(
					{ q: t.String({ minLength: 3, maxLength: 21 }) },
					{ additionalProperties: false },
				),
			},
		)
		.get("/people/:handle", async ({ actor, params }) => {
			await limitHandleChecks(limiter, actor.id);
			return friends.person(actor.id, params.handle);
		}, {
			session,
			params: t.Object({ handle }),
		})
		.get("/friends", ({ actor }) => friends.friends(actor.id), { session })
		.get("/friends/requests", ({ actor }) => friends.requests(actor.id), { session })
		.post(
			"/friends/requests",
			async ({ actor, body }) => {
				await limit(`friend-requests:${actor.id}`, 86_400, 20);
				return friends.request(actor.id, body.handle);
			},
			{ session, body: t.Object({ handle }, { additionalProperties: false }) },
		)
		.post(
			"/friends/requests/:userId/accept",
			({ actor, params }) => friends.accept(actor.id, params.userId),
			{ session, params },
		)
		.delete(
			"/friends/requests/:userId",
			({ actor, params }) => friends.dismiss(actor.id, params.userId),
			{ session, params },
		)
		.delete("/friends/:userId", ({ actor, params }) => friends.unfriend(actor.id, params.userId), {
			session,
			params,
		})
		.put("/blocks/:userId", ({ actor, params }) => friends.block(actor.id, params.userId), {
			session,
			params,
		})
		.delete("/blocks/:userId", ({ actor, params }) => friends.unblock(actor.id, params.userId), {
			session,
			params,
		});
}
