import { Elysia, t } from "elysia";

import { type GetSession, publicRoute, sessionGuard } from "../../http/auth-guard";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import { type ListsService, maxItems } from "./service";

const id = t.String({ minLength: 1, maxLength: 64 });
const params = t.Object({ id });
const itemParams = t.Object({ id, titleId: id });
const name = t.String({ minLength: 1, maxLength: 80 });
const description = t.String({ maxLength: 500 });

type Dependencies = {
	lists: ListsService;
	limiter: Pick<Limiter, "consume">;
	getSession: GetSession;
};

export function listRoutes({ lists, limiter, getSession }: Dependencies) {
	const limit = async (key: string, window: number, max: number) => {
		const result = await limiter.consume(key, { window, max });
		if (!result.allowed) {
			throw new ApiError("RATE_LIMITED", "Too many changes. Try again later.", {
				retryAfter: result.retryAfter ?? window,
			});
		}
	};
	/** ARCHITECTURE.md section 9: what publishes is 30 an hour, arranging is 120 a minute. */
	const publish = (userId: string) => limit(`publish:${userId}`, 3600, 30);
	const arrange = (userId: string) => limit(`lists:${userId}`, 60, 120);
	const session = "owner" as const;

	return new Elysia({ prefix: "/api", normalize: false })
		.use(sessionGuard(getSession))
		.get("/lists", ({ actor, query }) => lists.all(actor.id, query.titleId), {
			session,
			query: t.Object({ titleId: t.Optional(id) }, { additionalProperties: false }),
		})
		.post(
			"/lists",
			async ({ actor, body }) => {
				await publish(actor.id);
				return lists.create(actor.id, body);
			},
			{
				session,
				body: t.Object(
					{ name, description: t.Optional(description) },
					{ additionalProperties: false },
				),
			},
		)
		.get("/lists/:id", ({ actor, params }) => lists.get(actor.id, params.id), { session, params })
		.patch(
			"/lists/:id",
			async ({ actor, params, body }) => {
				await publish(actor.id);
				return lists.update(actor.id, params.id, body);
			},
			{
				session,
				params,
				body: t.Object(
					{ name: t.Optional(name), description: t.Optional(description) },
					{ additionalProperties: false, minProperties: 1 },
				),
			},
		)
		.delete(
			"/lists/:id",
			async ({ actor, params }) => {
				await arrange(actor.id);
				return lists.remove(actor.id, params.id);
			},
			{ session, params },
		)
		.put(
			"/lists/:id/items/:titleId",
			async ({ actor, params }) => {
				await arrange(actor.id);
				return lists.addItem(actor.id, params.id, params.titleId);
			},
			{ session, params: itemParams },
		)
		.delete(
			"/lists/:id/items/:titleId",
			async ({ actor, params }) => {
				await arrange(actor.id);
				return lists.removeItem(actor.id, params.id, params.titleId);
			},
			{ session, params: itemParams },
		)
		.put(
			"/lists/:id/order",
			async ({ actor, params, body }) => {
				await arrange(actor.id);
				return lists.reorder(actor.id, params.id, body.titleIds);
			},
			{
				session,
				params,
				body: t.Object(
					{ titleIds: t.Array(id, { maxItems }) },
					{ additionalProperties: false },
				),
			},
		)
		.post(
			"/lists/:id/share",
			async ({ actor, params }) => {
				await publish(actor.id);
				return lists.share(actor.id, params.id);
			},
			{ session, params },
		)
		.delete(
			"/lists/:id/share",
			// Not the publishing limit: taking a link back must keep working.
			async ({ actor, params }) => {
				await arrange(actor.id);
				return lists.unshare(actor.id, params.id);
			},
			{ session, params },
		)
		.get(
			"/shared-lists/:token",
			async ({ request, params }) => {
				const viewer = request.headers.has("cookie") ? await getSession(request.headers) : null;
				return lists.shared(viewer?.user.id ?? null, params.token);
			},
			{ ...publicRoute, params: t.Object({ token: id }) },
		);
}
