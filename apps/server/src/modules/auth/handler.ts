/**
 * Sits in front of Better Auth for what it does not do itself: a per-email
 * failure limit, a per-user password limit and our error envelope.
 */
import { createHash } from "node:crypto";

import { disabledAuthPaths } from "@nocturne/auth";

import type { GetSession } from "../../http/auth-guard";
import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";

const tooMany = (retryAfter: number) =>
	new ApiError("RATE_LIMITED", "Too many attempts. Try again later.", { retryAfter });

type Dependencies = {
	handler: (request: Request) => Promise<Response>;
	limiter: Limiter;
	getSession: GetSession;
	isDemo: (userId: string) => Promise<boolean>;
};

/**
 * All a demo sandbox may ask of Better Auth: who it is, leaving, and becoming a
 * real account. Everything else touches credentials, so new routes start refused.
 */
const demoAuthPaths = new Set(["/get-session", "/sign-out", "/sign-in/email", "/sign-up/email"]);

/**
 * Hashed so the limiter table holds no addresses. Better Auth also takes form
 * bodies here, which would skip this count, so only JSON with an email passes.
 */
async function emailKey(request: Request) {
	const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
	const body = (await request
		.clone()
		.json()
		.catch(() => null)) as { email?: unknown } | null;
	if (type !== "application/json" || typeof body?.email !== "string") {
		throw new ApiError("VALIDATION", "Send an email and password as JSON.");
	}
	const digest = createHash("sha256").update(body.email.trim().toLowerCase()).digest("hex");
	return `signin-fail:${digest}`;
}

export function createAuthHandler({ handler, limiter, getSession, isDemo }: Dependencies) {
	return async (request: Request) => {
		const path = new URL(request.url).pathname.replace(/^\/api\/auth/, "").replace(/\/+$/, "");
		if (disabledAuthPaths.some((off) => path === off || path.startsWith(`${off}/`))) {
			throw new ApiError("NOT_FOUND", "Not found.");
		}

		if (request.headers.has("cookie") && !demoAuthPaths.has(path)) {
			const session = await getSession(request.headers);
			if (session && (await isDemo(session.user.id))) {
				throw new ApiError("DEMO_RESTRICTED", "The demo account has no password to change.");
			}
		}

		// Both answer "is this the password?", so they share one count per account.
		if (path === "/change-password" || path === "/verify-password") {
			const session = await getSession(request.headers);
			if (session) {
				const limit = await limiter.consume(`password:${session.user.id}`, { window: 3600, max: 5 });
				if (!limit.allowed) throw tooMany(limit.retryAfter ?? 3600);
			}
		}

		// Counted before the attempt so parallel guesses cannot slip through, and
		// given back unless the password was wrong.
		const failureKey =
			path === "/sign-in/email" && request.method === "POST" ? await emailKey(request) : null;
		if (failureKey) {
			const limit = await limiter.consume(failureKey, { window: 900, max: 10 });
			if (!limit.allowed) throw tooMany(limit.retryAfter ?? 900);
		}
		const response = await handler(request);
		if (failureKey && response.status !== 401) await limiter.refund(failureKey);

		if (response.status === 429) throw tooMany(Number(response.headers.get("x-retry-after")) || 60);
		return response;
	};
}
