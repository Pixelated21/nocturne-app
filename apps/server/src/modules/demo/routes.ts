import { Elysia, t } from "elysia";

import { type GetSession, publicRoute } from "../../http/auth-guard";
import { addressHeader } from "../../http/client-ip";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import type { DemoService } from "./service";

type Dependencies = {
	demo: DemoService;
	limiter: Pick<Limiter, "consume">;
	getSession: GetSession;
};

export function demoRoutes({ demo, limiter, getSession }: Dependencies) {
	async function limit(key: string, max: number) {
		const result = await limiter.consume(key, { window: 3600, max });
		if (result.allowed) return;
		throw new ApiError("RATE_LIMITED", "Too many demos just now. Try again later.", {
			retryAfter: result.retryAfter ?? 3600,
		});
	}

	return new Elysia({ prefix: "/api", normalize: false }).post(
		"/demo",
		async ({ request, body, set }) => {
			const session = request.headers.has("cookie") ? await getSession(request.headers) : null;
			if (session) {
				if (await demo.isLive(session.user.id)) return { created: false };
				if (!body.switch && !(await demo.isDemo(session.user.id))) {
					throw new ApiError("CONFLICT", "You are signed in. Confirm that you want to switch to the demo.");
				}
			}
			// The address first, so one that is refused does not use up everyone's allowance.
			await limit(`demo:${request.headers.get(addressHeader) ?? "unknown"}`, 5);
			await limit("demo:all", 60);
			const { cookies } = await demo.create();
			set.headers["set-cookie"] = cookies;
			return { created: true };
		},
		{ ...publicRoute, body: t.Object({ switch: t.Optional(t.Boolean()) }, { additionalProperties: false }) },
	);
}
