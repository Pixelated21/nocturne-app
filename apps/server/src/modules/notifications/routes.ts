import { Elysia, t } from "elysia";

import { type GetSession, sessionGuard } from "../../http/auth-guard";
import { cursorPattern } from "../../http/cursor";
import type { NotificationsService } from "./service";

type Dependencies = { notifications: NotificationsService; getSession: GetSession };

export function notificationRoutes({ notifications, getSession }: Dependencies) {
	const session = "session" as const;
	return new Elysia({ prefix: "/api", normalize: false })
		.use(sessionGuard(getSession))
		.get("/notifications", ({ actor, query }) => notifications.list(actor.id, query), {
			session,
			query: t.Object(
				{
					cursor: t.Optional(t.String({ pattern: cursorPattern })),
					limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50, multipleOf: 1 })),
				},
				{ additionalProperties: false },
			),
		})
		.post("/notifications/read", ({ actor, body }) => notifications.markRead(actor.id, body), {
			session,
			body: t.Union([
				t.Object({ all: t.Literal(true) }, { additionalProperties: false }),
				t.Object(
					{ ids: t.Array(t.String({ minLength: 1, maxLength: 64 }), { minItems: 1, maxItems: 50 }) },
					{ additionalProperties: false },
				),
			]),
		});
}
