import type { Db } from "@nocturne/db";
import { userProfile } from "@nocturne/db/schema/app";
import { and, eq, ne, sql } from "drizzle-orm";

export type ProfileRow = typeof userProfile.$inferSelect;
export type ProfileChanges = Partial<Omit<ProfileRow, "userId" | "kind" | "demoExpiresAt">>;

export function createProfileRepo(db: Db) {
	const find = async (userId: string) =>
		(await db.select().from(userProfile).where(eq(userProfile.userId, userId)))[0];

	return {
		find,
		/** Safe to run twice: a second insert for the same user does nothing. */
		async insert(userId: string, handle: string) {
			await db
				.insert(userProfile)
				.values({ userId, handle })
				.onConflictDoNothing({ target: userProfile.userId });
		},
		async update(userId: string, changes: ProfileChanges) {
			await db.update(userProfile).set(changes).where(eq(userProfile.userId, userId));
		},
		async handleTaken(handle: string, byOtherThan: string) {
			const rows = await db
				.select({ userId: userProfile.userId })
				.from(userProfile)
				.where(and(sql`lower(${userProfile.handle}) = ${handle}`, ne(userProfile.userId, byOtherThan)));
			return rows.length > 0;
		},
	};
}
