import { Elysia, t } from "elysia";

import { type GetSession, sessionGuard } from "../../http/auth-guard";
import type { AccountService } from "./service";

export const accountRoutes = ({ account, getSession }: { account: AccountService; getSession: GetSession }) =>
	new Elysia({ prefix: "/api/me", normalize: false })
		.use(sessionGuard(getSession))
		.get("/sessions", ({ actor, request }) => account.sessions(actor.id, request.headers), { session: "user" })
		.delete("/sessions", ({ actor, request }) => account.revokeOthers(actor.id, request.headers), {
			session: "user",
		})
		.delete(
			"/sessions/:id",
			({ actor, request, params }) => account.revoke(actor.id, request.headers, params.id),
			{ session: "user", params: t.Object({ id: t.String({ maxLength: 80 }) }) },
		)
		.delete(
			"",
			async ({ actor, request, body, set }) => {
				const { cookies } = await account.remove(actor.id, request.headers, body.password);
				set.headers["set-cookie"] = cookies;
				return { ok: true };
			},
			{
				session: "user",
				body: t.Object({ password: t.String({ minLength: 1, maxLength: 128 }) }, { additionalProperties: false }),
			},
		);
