/**
 * Fixed-window limiter in Postgres. One upsert both counts and decides, so
 * parallel requests cannot all pass on a stale read.
 */
import type { Db } from "@nocturne/db";
import { rateLimits } from "@nocturne/db/schema/app";
import { eq, lt, sql } from "drizzle-orm";

export type LimitRule = { window: number; max: number };

const longestWindowMs = 86_400_000;

export function createLimiter(db: Db, now: () => number = Date.now) {
	return {
		async consume(key: string, { window, max }: LimitRule) {
			const at = now();
			const expired = sql`${rateLimits.windowStart} <= ${new Date(at - window * 1000).toISOString()}::timestamptz`;
			const [row] = await db
				.insert(rateLimits)
				.values({ key, windowStart: new Date(at), count: 1 })
				.onConflictDoUpdate({
					target: rateLimits.key,
					set: {
						windowStart: sql`case when ${expired} then excluded.window_start else ${rateLimits.windowStart} end`,
						count: sql`case when ${expired} then 1 else ${rateLimits.count} + 1 end`,
					},
				})
				.returning();
			if (!row) throw new Error("rate limit upsert returned no row");
			if (row.count <= max) return { allowed: true, retryAfter: null };
			const left = row.windowStart.getTime() + window * 1000 - at;
			return { allowed: false, retryAfter: Math.max(1, Math.ceil(left / 1000)) };
		},
		/** Gives back one attempt, for limits that only count failures. */
		async refund(key: string) {
			await db
				.update(rateLimits)
				.set({ count: sql`greatest(${rateLimits.count} - 1, 0)` })
				.where(eq(rateLimits.key, key));
		},
		async sweep() {
			await db.delete(rateLimits).where(lt(rateLimits.windowStart, new Date(now() - longestWindowMs)));
		},
	};
}

export type Limiter = ReturnType<typeof createLimiter>;
