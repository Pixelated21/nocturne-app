/** Sessions and account deletion (ARCHITECTURE.md sections 4, 5.1, 7 and 9). */
import { createHash } from "node:crypto";

import type { Db } from "@nocturne/db";
import { rateLimits, userProfile } from "@nocturne/db/schema/app";
import { session, user } from "@nocturne/db/schema/auth";
import { parties, partyMembers } from "@nocturne/db/schema/parties";
import { and, desc, eq, gt, isNull, ne, or, sql } from "drizzle-orm";

import { ApiError } from "../../http/errors";
import type { Limiter } from "../../http/rate-limit";
import type { PartyHub } from "../../realtime/party-hub";
import { closeCodes } from "../../realtime/protocol";
import type { SessionItem } from "./types";

type Dependencies = {
	db: Db;
	limiter: Pick<Limiter, "consume">;
	/** The id of the session this request came with. */
	currentSession: (headers: Headers) => Promise<string | null>;
	checkPassword: (headers: Headers, password: string) => Promise<boolean>;
	/** `set-cookie` values that remove the sign-in cookie. */
	expiredCookies: () => Promise<string[]>;
	live: () => Pick<PartyHub, "changed" | "dismiss" | "ended" | "recheck">;
	now?: () => number;
};

export function createAccount({
	db,
	limiter,
	currentSession,
	checkPassword,
	expiredCookies,
	live,
	now = Date.now,
}: Dependencies) {
	/** A demo sandbox has no password and only the one session. */
	async function realOnly(userId: string) {
		const [profile] = await db
			.select({ kind: userProfile.kind })
			.from(userProfile)
			.where(eq(userProfile.userId, userId));
		if (profile && profile.kind !== "user") {
			throw new ApiError("DEMO_RESTRICTED", "The demo account cannot change this.");
		}
	}

	return {
		async sessions(userId: string, headers: Headers): Promise<{ items: SessionItem[] }> {
			await realOnly(userId);
			const current = await currentSession(headers);
			const rows = await db
				.select({ id: session.id, userAgent: session.userAgent, createdAt: session.createdAt })
				.from(session)
				.where(and(eq(session.userId, userId), gt(session.expiresAt, new Date(now()))))
				.orderBy(desc(session.createdAt), desc(session.id));
			return {
				items: rows.map((row) => ({
					...row,
					createdAt: row.createdAt.toISOString(),
					current: row.id === current,
				})),
			};
		},

		async revoke(userId: string, headers: Headers, sessionId: string) {
			await realOnly(userId);
			if (sessionId === (await currentSession(headers))) {
				throw new ApiError("CONFLICT", "Use Sign out to leave this browser.");
			}
			const removed = await db
				.delete(session)
				.where(and(eq(session.id, sessionId), eq(session.userId, userId)))
				.returning({ id: session.id });
			if (!removed.length) throw new ApiError("NOT_FOUND", "Not found.");
			await live().recheck();
			return { ok: true };
		},

		async revokeOthers(userId: string, headers: Headers) {
			await realOnly(userId);
			const current = await currentSession(headers);
			if (!current) throw new ApiError("UNAUTHENTICATED", "Sign in to continue.");
			await db.delete(session).where(and(eq(session.userId, userId), ne(session.id, current)));
			await live().recheck();
			return { ok: true };
		},

		/**
		 * Deletes the user row; the schema cascades to everything that names it.
		 * Limiter counts carry the id or the email's hash, so they go too.
		 */
		async remove(userId: string, headers: Headers, password: string) {
			await realOnly(userId);
			const limit = await limiter.consume(`password:${userId}`, { window: 3600, max: 5 });
			if (!limit.allowed) {
				throw new ApiError("RATE_LIMITED", "Too many attempts. Try again later.", {
					retryAfter: limit.retryAfter ?? 3600,
				});
			}
			if (!(await checkPassword(headers, password))) {
				throw new ApiError("VALIDATION", "Check the highlighted fields.", {
					fields: { password: "That password is not right." },
				});
			}
			// Read the cookie names while there is still an account to sign out.
			const cookies = await expiredCookies();
			const seats = await db.transaction(async (tx) => {
				const found = await tx
					.select({ partyId: partyMembers.partyId, role: partyMembers.role })
					.from(partyMembers)
					.innerJoin(parties, eq(parties.id, partyMembers.partyId))
					.where(and(eq(partyMembers.userId, userId), isNull(partyMembers.leftAt), ne(parties.state, "ended")));
				const [removed] = await tx.delete(user).where(eq(user.id, userId)).returning({ email: user.email });
				if (removed) {
					const digest = createHash("sha256").update(removed.email.toLowerCase()).digest("hex");
					await tx
						.delete(rateLimits)
						.where(
							or(
								sql`strpos(${rateLimits.key}, ${userId}) > 0`,
								eq(rateLimits.key, `signin-fail:${digest}`),
							),
						);
				}
				return found;
			});
			// Told only once it is true. Parties they hosted went with the account.
			for (const { partyId, role } of seats) {
				if (role === "host") live().ended(partyId);
				else {
					live().dismiss(partyId, userId, closeCodes.sessionEnded);
					live().changed(partyId);
				}
			}
			return { cookies };
		},
	};
}

export type AccountService = ReturnType<typeof createAccount>;
