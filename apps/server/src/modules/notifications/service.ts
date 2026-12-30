/** A person's own notifications (ARCHITECTURE.md sections 4 and 5.1). */
import type { Db } from "@nocturne/db";
import { notifications } from "@nocturne/db/schema/activity";
import { userProfile } from "@nocturne/db/schema/app";
import { parties } from "@nocturne/db/schema/parties";
import { and, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";

import { olderThan, pageOf } from "../../http/cursor";
import { ApiError } from "../../http/errors";
import type { NotificationPage } from "./types";

const keepReadMs = 90 * 86_400_000;

export type MarkRead = { all: true } | { ids: string[] };

export function createNotifications({ db, now = Date.now }: { db: Db; now?: () => number }) {
	const mine = (userId: string) => eq(notifications.userId, userId);
	const unread = (userId: string) =>
		db.$count(notifications, and(mine(userId), isNull(notifications.readAt)));

	return {
		async list(
			userId: string,
			{ cursor, limit = 24 }: { cursor?: string; limit?: number },
		): Promise<NotificationPage> {
			const found = await db
				.select({
					id: notifications.id,
					type: notifications.type,
					readAt: notifications.readAt,
					createdAt: notifications.createdAt,
					handle: userProfile.handle,
					partyId: parties.id,
					partyName: parties.name,
				})
				.from(notifications)
				.innerJoin(userProfile, eq(userProfile.userId, notifications.actorId))
				.leftJoin(parties, eq(parties.id, notifications.partyId))
				.where(and(mine(userId), olderThan(cursor, notifications.createdAt, notifications.id)))
				.orderBy(desc(notifications.createdAt), desc(notifications.id))
				.limit(limit + 1);
			const { rows, nextCursor } = pageOf(found, limit);
			return {
				nextCursor,
				items: rows.map(({ readAt, createdAt, partyId, partyName, ...row }) => ({
					...row,
					party: partyId && partyName !== null ? { id: partyId, name: partyName } : null,
					read: readAt !== null,
					createdAt: createdAt.toISOString(),
				})),
			};
		},

		/** All of them must be the caller's own, or nothing is marked. */
		async markRead(userId: string, which: MarkRead) {
			const chosen = "ids" in which ? inArray(notifications.id, which.ids) : undefined;
			if ("ids" in which) {
				const owned = await db.$count(notifications, and(mine(userId), chosen));
				if (owned !== new Set(which.ids).size) throw new ApiError("NOT_FOUND", "Not found.");
			}
			await db
				.update(notifications)
				.set({ readAt: new Date(now()) })
				.where(and(mine(userId), isNull(notifications.readAt), chosen));
			return { unread: await unread(userId) };
		},

		/** Read notifications are kept for 90 days. */
		async retain() {
			await db
				.delete(notifications)
				.where(
					and(
						isNotNull(notifications.readAt),
						lt(notifications.createdAt, new Date(now() - keepReadMs)),
					),
				);
		},
	};
}

export type NotificationsService = ReturnType<typeof createNotifications>;
