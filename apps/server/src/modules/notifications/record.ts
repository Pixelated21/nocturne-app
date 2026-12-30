/** Writes notifications, inside the transaction of what they announce. */
import type { Db } from "@nocturne/db";
import { notifications } from "@nocturne/db/schema/activity";
import { and, eq, inArray } from "drizzle-orm";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Type = (typeof notifications.$inferSelect)["type"];

/**
 * Call only when something really changed, never on a retry. A later, separate
 * occurrence reuses the row and reads as new again, so nobody can stack them.
 */
export async function notify(
	tx: Tx,
	{ userId, type, actorId }: { userId: string; type: Type; actorId: string },
	now: number,
) {
	const createdAt = new Date(now);
	await tx
		.insert(notifications)
		.values({ id: Bun.randomUUIDv7(), userId, type, actorId, dedupeKey: `${type}:${actorId}`, createdAt })
		.onConflictDoUpdate({
			target: [notifications.userId, notifications.dedupeKey],
			set: { createdAt, readAt: null },
		});
}

/** Removes what `actorId` had told `userId`, once it is no longer true. */
export const withdraw = (tx: Tx, userId: string, actorId: string, types: Type[]) =>
	tx
		.delete(notifications)
		.where(
			and(
				eq(notifications.userId, userId),
				eq(notifications.actorId, actorId),
				inArray(notifications.type, types),
			),
		);
