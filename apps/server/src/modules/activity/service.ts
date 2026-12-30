/** The feed and the diary (ARCHITECTURE.md sections 2, 4, 5.1 and 11). */
import type { Db } from "@nocturne/db";
import { activityEvents } from "@nocturne/db/schema/activity";
import { userProfile } from "@nocturne/db/schema/app";
import { lists, titles } from "@nocturne/db/schema/catalog";
import { blocks, friendships } from "@nocturne/db/schema/friends";
import { and, desc, eq, sql } from "drizzle-orm";

import { olderThan, pageOf } from "../../http/cursor";
import { createProfileService } from "../profile/service";
import { posterUrl } from "../titles/service";
import type { ActivityPage, Scope } from "./types";

export function createActivity({ db }: { db: Db }) {
	const profiles = createProfileService(db);

	/**
	 * Accepted friends of the same realm who share their activity, with no block
	 * either way. Checked on every read, so a change applies at once.
	 */
	const fromFriends = (userId: string, kind: "user" | "cast") =>
		and(
			eq(userProfile.kind, kind),
			eq(userProfile.activityVisibility, "friends"),
			sql`exists (select 1 from ${friendships} where ${friendships.status} = 'accepted' and (
				(${friendships.userA} = ${userId} and ${friendships.userB} = ${activityEvents.userId}) or
				(${friendships.userB} = ${userId} and ${friendships.userA} = ${activityEvents.userId})))`,
			sql`not exists (select 1 from ${blocks} where
				(${blocks.blockerId} = ${userId} and ${blocks.blockedId} = ${activityEvents.userId}) or
				(${blocks.blockedId} = ${userId} and ${blocks.blockerId} = ${activityEvents.userId}))`,
		);

	return {
		async list(
			userId: string,
			{ scope, cursor, limit = 24 }: { scope: Scope; cursor?: string; limit?: number },
		): Promise<ActivityPage> {
			const me = await profiles.ensure(userId);
			const found = await db
				.select({
					id: activityEvents.id,
					type: activityEvents.type,
					data: activityEvents.data,
					createdAt: activityEvents.createdAt,
					handle: userProfile.handle,
					mediaType: titles.mediaType,
					tmdbId: titles.externalId,
					name: titles.name,
					source: titles.source,
					posterPath: titles.posterPath,
					purgedAt: titles.purgedAt,
					listName: lists.name,
				})
				.from(activityEvents)
				.innerJoin(userProfile, eq(userProfile.userId, activityEvents.userId))
				.leftJoin(titles, eq(titles.id, activityEvents.titleId))
				.leftJoin(lists, eq(lists.id, activityEvents.listId))
				.where(
					and(
						scope === "me"
							? eq(activityEvents.userId, userId)
							: fromFriends(userId, me.kind === "user" ? "user" : "cast"),
						olderThan(cursor, activityEvents.createdAt, activityEvents.id),
					),
				)
				.orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
				.limit(limit + 1);
			const { rows, nextCursor } = pageOf(found, limit);
			return {
				nextCursor,
				items: rows.map((row) => ({
					...row.data,
					id: row.id,
					type: row.type,
					handle: row.handle,
					createdAt: row.createdAt.toISOString(),
					title:
						row.mediaType && row.tmdbId !== null && !row.purgedAt
							? {
									mediaType: row.mediaType,
									tmdbId: row.tmdbId,
									name: row.name ?? "",
									poster: posterUrl({ source: row.source ?? "fixture", posterPath: row.posterPath }),
								}
							: null,
					list: row.listName === null ? null : { name: row.listName },
				})),
			};
		},
	};
}

export type ActivityService = ReturnType<typeof createActivity>;
