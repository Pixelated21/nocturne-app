import type { Db } from "@nocturne/db";
import * as schema from "@nocturne/db/schema/auth";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

/**
 * Features v1 does not offer: there is no email provider, profiles are ours, and
 * sessions are listed and ended through `/api/me`, which never returns a token.
 */
export const disabledAuthPaths = [
	"/update-user",
	"/change-email",
	"/delete-user",
	"/request-password-reset",
	"/reset-password",
	"/send-verification-email",
	"/list-sessions",
	"/revoke-session",
	"/revoke-sessions",
	"/revoke-other-sessions",
	"/update-session",
];

const day = 86_400;

/**
 * A session for a demo sandbox, which has no password to sign in with. Server
 * only: it has no route, so no request can name a user.
 */
const demoSession = {
	id: "demo-session",
	endpoints: {
		createDemoSession: createAuthEndpoint.serverOnly(
			{ method: "POST", body: z.object({ userId: z.string() }) },
			async (context) => {
				const found = await context.context.internalAdapter.findUserById(context.body.userId);
				if (!found) throw new APIError("NOT_FOUND");
				const session = await context.context.internalAdapter.createSession(found.id);
				await setSessionCookie(context, { session, user: found });
				return { ok: true };
			},
		),
	},
};

type Rule = { window: number; max: number };

type Options = {
	db: Db;
	secret: string;
	origin: string;
	/** The shared Postgres limiter. */
	consume: (key: string, rule: Rule) => Promise<{ allowed: boolean; retryAfter: number | null }>;
	onUserCreated: (userId: string) => Promise<void>;
	log: (level: string, message: string) => void;
};

/** One origin: Better Auth's default `SameSite=Lax`, `HttpOnly` cookies apply. */
export function createAuth({ db, secret, origin, consume, onUserCreated, log }: Options) {
	return betterAuth({
		database: drizzleAdapter(db, { provider: "pg", schema }),
		baseURL: origin,
		trustedOrigins: [origin],
		secret,
		logger: { log: (level, message) => log(level, message) },
		emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
		// Database sessions, so signing out ends them on the server.
		session: { expiresIn: 30 * day, updateAge: day },
		disabledPaths: disabledAuthPaths,
		plugins: [demoSession],
		rateLimit: {
			// Off by default outside production; we want it everywhere (D3).
			enabled: true,
			window: 60,
			max: 300,
			customRules: {
				"/sign-in/email": { window: 300, max: 10 },
				"/sign-up/email": { window: 3600, max: 10 },
				// Otherwise a stolen session could guess the password quickly.
				"/verify-password": { window: 3600, max: 5 },
			},
			customStorage: {
				// Keys are `<address>|<path>`. Sign-up also has a daily limit.
				async consume(key: string, rule: Rule) {
					const first = await consume(`auth:${key}`, rule);
					if (!first.allowed || !key.endsWith("|/sign-up/email")) return first;
					return consume(`auth-day:${key}`, { window: day, max: 20 });
				},
			},
		},
		advanced: {
			database: { generateId: () => Bun.randomUUIDv7() },
			// Set by the server's address resolver; client-sent headers are removed there.
			ipAddress: { ipAddressHeaders: ["x-nocturne-ip"], ipv6Subnet: 64 },
		},
		databaseHooks: {
			user: {
				create: {
					before: async (user) => {
						// Reserved for the demo and its cast, which are never signed up.
						if (user.email.toLowerCase().endsWith(".invalid")) {
							throw new APIError("BAD_REQUEST", { message: "Enter a real email address." });
						}
						const name = user.name.trim();
						if (name.length < 1 || name.length > 80) {
							throw new APIError("BAD_REQUEST", { message: "Enter a name up to 80 characters." });
						}
						return { data: { ...user, name, image: null } };
					},
					after: async (user) => onUserCreated(user.id),
				},
			},
		},
		hooks: {
			before: createAuthMiddleware(async (context) => {
				// A password change always ends the other sessions.
				if (context.path === "/change-password" && context.body) {
					context.body.revokeOtherSessions = true;
				}
			}),
		},
	});
}
