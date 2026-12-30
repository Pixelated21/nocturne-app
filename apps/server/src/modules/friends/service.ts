/** Friends, people and blocks (ARCHITECTURE.md sections 2, 4, 5.1 and 7). */
import type { Db } from "@nocturne/db";
import { userProfile } from "@nocturne/db/schema/app";
import { userTitles } from "@nocturne/db/schema/catalog";
import { blocks, friendships } from "@nocturne/db/schema/friends";
import { and, asc, eq, inArray, ne, notInArray, or, sql } from "drizzle-orm";

import { ApiError } from "../../http/errors";
import { notify, withdraw } from "../notifications/record";
import { createProfileService } from "../profile/service";
import type { FriendRequests, Friends, Person, PersonCard, Relation } from "./types";

export const declineWaitMs = 30 * 86_400_000;
export const maxPending = 50;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Row = typeof friendships.$inferSelect;
type Profile = typeof userProfile.$inferSelect;
type Dependencies = {
	db: Db;
	now?: () => number;
	/** Told once a block is committed. */
	onBlock?: (blockerId: string, blockedId: string) => Promise<void>;
};

const notFound = () => new ApiError("NOT_FOUND", "Not found.");
const bareHandle = (value: string) => value.replaceAll("\u0000", "").replace(/^@/, "").toLowerCase();
const yourself = () => new ApiError("VALIDATION", "That is you.", { fields: { handle: "That is you." } });

/** The realm rule: real people meet real people; a demo sandbox meets the cast only. */
const reachableKind = (viewer: Profile) => (viewer.kind === "user" ? "user" : "cast");

const pair = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);
const rowOf = (a: string, b: string) => {
	const [userA, userB] = pair(a, b);
	return and(eq(friendships.userA, userA), eq(friendships.userB, userB));
};

function relationOf(userId: string, row: Row | undefined): Relation {
	if (row?.status === "accepted") return "friends";
	if (row?.status === "pending") return row.requestedBy === userId ? "outgoing" : "incoming";
	return "none";
}

export function createFriends({ db, now = Date.now, onBlock }: Dependencies) {
	const profiles = createProfileService(db);

	const rowBetween = async (source: Db | Tx, a: string, b: string) =>
		(await source.select().from(friendships).where(rowOf(a, b)))[0];

	const blockedEither = async (source: Db | Tx, me: string, other: string) => {
		const rows = await source
			.select()
			.from(blocks)
			.where(
				or(
					and(eq(blocks.blockerId, me), eq(blocks.blockedId, other)),
					and(eq(blocks.blockerId, other), eq(blocks.blockedId, me)),
				),
			);
		return {
			byMe: rows.some((row) => row.blockerId === me),
			byThem: rows.some((row) => row.blockerId === other),
		};
	};

	/** Anything that changes one pair takes its turn, so crossing requests and blocks cannot interleave. */
	const lockPair = (tx: Tx, a: string, b: string) =>
		tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pair:${pair(a, b).join(":")}`}))`);

	const withPair = <T>(a: string, b: string, work: (tx: Tx) => Promise<T>) =>
		db.transaction(async (tx) => {
			await lockPair(tx, a, b);
			return work(tx);
		});

	/** Somebody the caller may see at all, or nothing. Blocks are checked separately. */
	async function findPerson(userId: string, by: { handle: string } | { id: string }) {
		const me = await profiles.ensure(userId);
		const [them] = await db
			.select()
			.from(userProfile)
			.where(
				"id" in by
					? eq(userProfile.userId, by.id)
					: sql`lower(${userProfile.handle}) = ${bareHandle(by.handle)}`,
			);
		if (!them || (them.userId !== userId && them.kind !== reachableKind(me))) throw notFound();
		return them;
	}

	const people = async (ids: string[]): Promise<Person[]> =>
		ids.length
			? db
					.select({ id: userProfile.userId, handle: userProfile.handle })
					.from(userProfile)
					.where(inArray(userProfile.userId, ids))
					.orderBy(asc(userProfile.handle))
			: [];

	const rowsOf = (userId: string, status: "pending" | "accepted") =>
		db
			.select()
			.from(friendships)
			.where(
				and(
					eq(friendships.status, status),
					or(eq(friendships.userA, userId), eq(friendships.userB, userId)),
				),
			);
	const otherIn = (userId: string) => (row: Row) => (row.userA === userId ? row.userB : row.userA);

	/** Both ways of accepting come through here, so the asker is told exactly once. */
	const accept = async (tx: Tx, accepter: string, asker: string) => {
		await tx
			.update(friendships)
			.set({ status: "accepted", acceptedAt: new Date(now()) })
			.where(rowOf(accepter, asker));
		await notify(tx, { userId: asker, type: "friend_accept", actorId: accepter }, now());
	};

	async function library(userId: string) {
		const rows = await db
			.select({ status: userTitles.status, count: sql<number>`count(*)::int` })
			.from(userTitles)
			.where(eq(userTitles.userId, userId))
			.groupBy(userTitles.status);
		const counts = { all: 0, want: 0, watching: 0, completed: 0, on_hold: 0, dropped: 0 };
		for (const row of rows) {
			counts[row.status] = row.count;
			counts.all += row.count;
		}
		return counts;
	}

	return {
		/** Handle prefix only, at most ten, nobody blocked in either direction. */
		async search(userId: string, query: string) {
			const prefix = bareHandle(query);
			if (prefix.length < 3) {
				throw new ApiError("VALIDATION", "Type at least 3 characters.", {
					fields: { q: "Type at least 3 characters." },
				});
			}
			const me = await profiles.ensure(userId);
			const found = await db
				.select({ id: userProfile.userId, handle: userProfile.handle })
				.from(userProfile)
				.where(
					and(
						sql`lower(${userProfile.handle}) like ${`${prefix.replace(/[\\%_]/g, "\\$&")}%`}`,
						eq(userProfile.kind, reachableKind(me)),
						ne(userProfile.userId, userId),
						notInArray(
							userProfile.userId,
							db.select({ id: blocks.blockedId }).from(blocks).where(eq(blocks.blockerId, userId)),
						),
						notInArray(
							userProfile.userId,
							db.select({ id: blocks.blockerId }).from(blocks).where(eq(blocks.blockedId, userId)),
						),
					),
				)
				.orderBy(asc(userProfile.handle))
				.limit(10);
			const items = await Promise.all(
				found.map(async (row) => ({
					...row,
					relation: relationOf(userId, await rowBetween(db, userId, row.id)),
				})),
			);
			return { items };
		},

		async person(userId: string, handle: string): Promise<PersonCard> {
			const them = await findPerson(userId, { handle });
			const card = { id: them.userId, handle: them.handle, library: null };
			if (them.userId === userId) return { ...card, relation: "self" };
			const blocked = await blockedEither(db, userId, them.userId);
			if (blocked.byMe) return { ...card, relation: "blocked" };
			if (blocked.byThem) throw notFound();
			const relation = relationOf(userId, await rowBetween(db, userId, them.userId));
			const visible = relation === "friends" && them.activityVisibility !== "private";
			return { ...card, relation, library: visible ? await library(them.userId) : null };
		},

		async friends(userId: string): Promise<Friends> {
			const accepted = await rowsOf(userId, "accepted");
			const blocked = await db
				.select({ id: blocks.blockedId })
				.from(blocks)
				.where(eq(blocks.blockerId, userId));
			return {
				items: await people(accepted.map(otherIn(userId))),
				blocked: await people(blocked.map((row) => row.id)),
			};
		},

		async requests(userId: string): Promise<FriendRequests> {
			const pending = await rowsOf(userId, "pending");
			const ids = (mine: boolean) =>
				pending.filter((row) => (row.requestedBy === userId) === mine).map(otherIn(userId));
			return { incoming: await people(ids(false)), outgoing: await people(ids(true)) };
		},

		/** Asking somebody who has already asked you accepts theirs. */
		async request(userId: string, handle: string) {
			const them = await findPerson(userId, { handle });
			const other = them.userId;
			if (other === userId) throw yourself();
			const relation = await db.transaction(async (tx): Promise<Relation> => {
				// The pending cap holds per sender. Always this lock first, then the pair's.
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`friends:${userId}`}))`);
				await lockPair(tx, userId, other);
				const blocked = await blockedEither(tx, userId, other);
				if (blocked.byMe) throw new ApiError("CONFLICT", "Unblock this person first.");
				if (blocked.byThem) throw notFound();

				const row = await rowBetween(tx, userId, other);
				if (row?.status === "accepted") return "friends";
				// The cast say yes at once (ARCHITECTURE.md section 8): no wait, no cap.
				const cast = them.kind === "cast";
				if (row?.status === "pending") {
					if (row.requestedBy === userId) return "outgoing";
					await accept(tx, userId, other);
					return "friends";
				}
				if (!cast && row?.declinedAt && now() - row.declinedAt.getTime() < declineWaitMs) {
					throw new ApiError("CONFLICT", "You cannot send this request yet. Try again later.");
				}
				const waiting = await tx.$count(
					friendships,
					and(eq(friendships.status, "pending"), eq(friendships.requestedBy, userId)),
				);
				if (!cast && waiting >= maxPending) {
					throw new ApiError("CONFLICT", `You have ${maxPending} requests waiting. Cancel some first.`);
				}
				const [userA, userB] = pair(userId, other);
				const fresh = {
					requestedBy: userId,
					status: "pending" as const,
					createdAt: new Date(now()),
					acceptedAt: null,
					declinedAt: null,
				};
				await tx
					.insert(friendships)
					.values({ userA, userB, ...fresh })
					.onConflictDoUpdate({ target: [friendships.userA, friendships.userB], set: fresh });
				if (cast) {
					await accept(tx, other, userId);
					return "friends";
				}
				await notify(tx, { userId: other, type: "friend_request", actorId: userId }, now());
				return "outgoing";
			});
			return { id: other, handle: them.handle, relation };
		},

		/** Only the person who was asked. Accepting twice changes nothing. */
		accept: (userId: string, other: string) =>
			withPair(userId, other, async (tx) => {
				const row = await rowBetween(tx, userId, other);
				if (!row || row.status === "declined" || userId === other) throw notFound();
				if (row.requestedBy === userId) {
					if (row.status === "accepted") return { relation: "friends" as const };
					throw new ApiError("FORBIDDEN", "Only the person you asked can accept.");
				}
				if (row.status === "pending") await accept(tx, userId, other);
				return { relation: "friends" as const };
			}),

		/** Withdraws your own request, or declines theirs. */
		dismiss: (userId: string, other: string) =>
			withPair(userId, other, async (tx) => {
				const row = await rowBetween(tx, userId, other);
				if (row?.status !== "pending") throw notFound();
				if (row.requestedBy === userId) {
					await tx.delete(friendships).where(rowOf(userId, other));
					await withdraw(tx, other, userId, ["friend_request"]);
				} else {
					await tx
						.update(friendships)
						.set({ status: "declined", declinedAt: new Date(now()) })
						.where(rowOf(userId, other));
					await withdraw(tx, userId, other, ["friend_request"]);
				}
				return { relation: "none" as const };
			}),

		unfriend: (userId: string, other: string) =>
			withPair(userId, other, async (tx) => {
				const removed = await tx
					.delete(friendships)
					.where(and(rowOf(userId, other), eq(friendships.status, "accepted")))
					.returning();
				if (!removed.length) throw notFound();
				return { relation: "none" as const };
			}),

		/** Silent: nothing tells the other person. A declined row stays, so the wait is not reset. */
		async block(userId: string, other: string) {
			await findPerson(userId, { id: other });
			if (other === userId) throw yourself();
			const blocked = await withPair(userId, other, async (tx) => {
				await tx.insert(blocks).values({ blockerId: userId, blockedId: other }).onConflictDoNothing();
				await tx
					.delete(friendships)
					.where(and(rowOf(userId, other), ne(friendships.status, "declined")));
				await withdraw(tx, userId, other, ["friend_request", "friend_accept", "party_invite"]);
				await withdraw(tx, other, userId, ["friend_request", "friend_accept", "party_invite"]);
				return { relation: "blocked" as const };
			});
			await onBlock?.(userId, other);
			return blocked;
		},

		/** Lifts only the caller's own block, and restores nothing. */
		unblock: (userId: string, other: string) =>
			withPair(userId, other, async (tx) => {
				await tx.delete(blocks).where(and(eq(blocks.blockerId, userId), eq(blocks.blockedId, other)));
				return { relation: "none" as const };
			}),
	};
}

export type FriendsService = ReturnType<typeof createFriends>;
