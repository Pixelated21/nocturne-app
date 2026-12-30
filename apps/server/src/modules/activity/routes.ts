import { Elysia, t } from "elysia";

import { type GetSession, sessionGuard } from "../../http/auth-guard";
import { cursorPattern } from "../../http/cursor";
import type { ActivityService } from "./service";

export function activityRoutes({ activity, getSession }: { activity: ActivityService; getSession: GetSession }) {
	return new Elysia({ prefix: "/api", normalize: false })
		.use(sessionGuard(getSession))
		.get("/activity", ({ actor, query }) => activity.list(actor.id, query), {
			session: "session",
			query: t.Object(
				{
					scope: t.Union([t.Literal("friends"), t.Literal("me")]),
					cursor: t.Optional(t.String({ pattern: cursorPattern })),
					limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50, multipleOf: 1 })),
				},
				{ additionalProperties: false },
			),
		});
}
