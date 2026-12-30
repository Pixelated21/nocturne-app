/**
 * Demo sandboxes (ARCHITECTURE.md section 8): a private `demo` user per visitor,
 * seeded from the template and deleted with everything it owns after 24 hours.
 * The cast are shared fictional accounts that nobody can sign in to.
 */
import type { Db } from "@nocturne/db";
import { activityEvents, notifications } from "@nocturne/db/schema/activity";
import { userProfile } from "@nocturne/db/schema/app";
import { user } from "@nocturne/db/schema/auth";
import { episodeWatches, listItems, lists, reviews, titles, userTitles } from "@nocturne/db/schema/catalog";
import { friendships } from "@nocturne/db/schema/friends";
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";

import { ApiError } from "../../http/errors";
import type { Titles } from "../titles/service";
import type { TitleView } from "../titles/types";
import { cast, catalogue, demoLists, filmStatuses, seriesStatuses } from "./template";

export const demoLifeMs = 86_400_000;
export const demoCap = 500;

const hour = 3_600_000;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type Dependencies = {
	db: Db;
	titles: Titles;
	/** Makes a session for the sandbox and returns its `set-cookie` values. */
	startSession: (userId: string) => Promise<string[]>;
	now?: () => number;
	cap?: number;
};

const castId = (handle: string) => `cast-${handle}`;

export function createDemo({ db, titles: catalog, startSession, now = Date.now, cap = demoCap }: Dependencies) {
	/** The template's 40 titles, stored. One the upstream cannot give is left out. */
	async function templateTitles() {
		const { films, series } = catalogue[catalog.source];
		const wanted = [
			...films.map((id) => ["movie", id] as const),
			...series.map((id) => ["tv", id] as const),
		];
		const found: (TitleView | null)[] = [];
		// A few at a time: the first demo in live mode must not burst the upstream.
		for (let from = 0; from < wanted.length; from += 8) {
			found.push(
				...(await Promise.all(
					wanted.slice(from, from + 8).map(([type, id]) =>
						catalog.title(type, id).then(
							(title) => (title.unavailable ? null : title),
							(error) => {
								if (error instanceof ApiError) return null;
								throw error;
							},
						),
					),
				)),
			);
		}
		if (!found.some(Boolean)) {
			throw new ApiError("CATALOG_UNAVAILABLE", "The catalogue is unavailable, so the demo cannot start.");
		}
		return found;
	}

	/**
	 * Creates the cast, and writes what they watched again once it is a day old,
	 * so their news never reads as months stale.
	 */
	async function seedCast(tx: Tx, found: (TitleView | null)[]) {
		const ids = cast.map((member) => castId(member.handle));
		const at = now();
		const [recent] = await tx
			.select({ id: activityEvents.id })
			.from(activityEvents)
			.innerJoin(titles, eq(titles.id, activityEvents.titleId))
			.where(
				and(
					inArray(activityEvents.userId, ids),
					eq(titles.source, catalog.source),
					gt(activityEvents.createdAt, new Date(at - demoLifeMs)),
				),
			)
			.limit(1);
		if (recent) return;

		await tx
			.insert(user)
			.values(
				cast.map(({ handle }) => ({
					id: castId(handle),
					name: handle,
					// `.invalid` cannot be signed up for; see the auth package.
					email: `${handle}@cast.invalid`,
				})),
			)
			.onConflictDoNothing();
		await tx
			.insert(userProfile)
			.values(
				cast.map(({ handle }) => ({
					userId: castId(handle),
					kind: "cast" as const,
					handle,
					onboardedAt: new Date(at),
				})),
			)
			.onConflictDoNothing();
		for (const table of [activityEvents, reviews, userTitles, lists]) {
			await tx.delete(table).where(inArray(table.userId, ids));
		}

		let age = 0;
		const ago = () => new Date(at - ++age * hour);
		for (const member of cast) {
			const userId = castId(member.handle);
			for (const [position, rating] of member.watched) {
				const titleId = found[position]?.id;
				if (!titleId) continue;
				const when = ago();
				await tx.insert(userTitles).values({ userId, titleId, status: "completed", rating });
				await tx.insert(activityEvents).values({
					id: Bun.randomUUIDv7(),
					userId,
					titleId,
					type: "tracked",
					data: { action: "status", status: "completed", rating },
					createdAt: when,
				});
			}
			for (const [position, body] of member.reviews) {
				const titleId = found[position]?.id;
				if (!titleId) continue;
				const when = ago();
				await tx
					.insert(reviews)
					.values({ id: Bun.randomUUIDv7(), userId, titleId, body, createdAt: when, updatedAt: when });
				await tx
					.insert(activityEvents)
					.values({ id: Bun.randomUUIDv7(), userId, titleId, type: "review", createdAt: when });
			}
			if (member.list) {
				await addList(tx, userId, member.list.name, "", member.list.titles, found, ago());
			}
		}
	}

	async function addList(
		tx: Tx,
		userId: string,
		name: string,
		description: string,
		positions: number[],
		found: (TitleView | null)[],
		at: Date,
	) {
		const listId = Bun.randomUUIDv7();
		await tx.insert(lists).values({ id: listId, userId, name, description, createdAt: at, updatedAt: at });
		const items = positions.flatMap((position) => found[position]?.id ?? []);
		if (items.length) {
			await tx
				.insert(listItems)
				.values(items.map((titleId, i) => ({ listId, titleId, position: i + 1, addedAt: at })));
		}
		await tx
			.insert(activityEvents)
			.values({ id: Bun.randomUUIDv7(), userId, type: "list", listId, createdAt: at });
	}

	/** The sandbox's own library, lists, friends and news. */
	async function seed(tx: Tx, userId: string, found: (TitleView | null)[]) {
		const at = now();
		const today = new Date(at).toISOString().slice(0, 10);
		const statuses = [...filmStatuses, ...seriesStatuses];
		const watches: (typeof episodeWatches.$inferInsert)[] = [];
		const rows: (typeof userTitles.$inferInsert)[] = [];
		const events: (typeof activityEvents.$inferInsert)[] = [];
		for (const [position, title] of found.entries()) {
			const status = statuses[position];
			if (!title || !status) continue;
			const titleId = title.id;
			// The first series in progress is the one touched last.
			const updatedAt = new Date(at - (position + 1) * hour);
			const rating = status === "completed" ? 6 + (position % 5) : null;
			rows.push({
				userId,
				titleId,
				status,
				rating,
				startedOn: status === "want" ? null : today,
				completedOn: status === "completed" ? today : null,
				createdAt: updatedAt,
				updatedAt,
			});
			if (position >= 22 && position < 26) {
				const data = { action: "status" as const, status, rating };
				events.push({ id: Bun.randomUUIDv7(), userId, titleId, type: "tracked", data, createdAt: updatedAt });
			}
			if (title.mediaType !== "tv" || status === "want") continue;
			for (const season of title.seasons) {
				if (season.number < 1) continue;
				const seen = status === "completed" ? season.episodeCount : season.number === 1 ? 3 : 0;
				for (let n = 1; n <= Math.min(seen, season.episodeCount); n++) {
					watches.push({ userId, titleId, seasonNumber: season.number, episodeNumber: n, watchedAt: updatedAt });
				}
			}
		}
		await tx.insert(userTitles).values(rows);
		for (let from = 0; from < watches.length; from += 1000) {
			await tx.insert(episodeWatches).values(watches.slice(from, from + 1000));
		}
		if (events.length) await tx.insert(activityEvents).values(events);
		for (const [i, list] of demoLists.entries()) {
			const when = new Date(at - (i + 30) * hour);
			await addList(tx, userId, list.name, list.description, list.titles, found, when);
		}

		for (const [i, member] of cast.entries()) {
			if (member.relation === "stranger") continue;
			const other = castId(member.handle);
			const friends = member.relation === "friend";
			const when = new Date(at - (i + 1) * hour);
			// The table keeps the lower id first; demo ids are UUIDs and sort before "cast-".
			await tx.insert(friendships).values({
				userA: userId,
				userB: other,
				requestedBy: friends ? userId : other,
				status: friends ? "accepted" : "pending",
				createdAt: when,
				acceptedAt: friends ? when : null,
			});
			const type = friends ? ("friend_accept" as const) : ("friend_request" as const);
			await tx.insert(notifications).values({
				id: Bun.randomUUIDv7(),
				userId,
				type,
				actorId: other,
				dedupeKey: `${type}:${other}`,
				// The older two have been seen; the rest wait in the badge.
				readAt: i === 2 || i === 3 ? when : null,
				createdAt: when,
			});
		}
	}

	const live = () => and(eq(userProfile.kind, "demo"), gt(userProfile.demoExpiresAt, new Date(now())));

	return {
		/** Whether this account is a sandbox that has not run out. */
		async isLive(userId: string) {
			const [row] = await db
				.select({ id: userProfile.userId })
				.from(userProfile)
				.where(and(live(), eq(userProfile.userId, userId)));
			return !!row;
		},

		/** Whether it is a sandbox at all, run out or not: restrictions apply either way. */
		async isDemo(userId: string) {
			const [row] = await db
				.select({ kind: userProfile.kind })
				.from(userProfile)
				.where(eq(userProfile.userId, userId));
			return row?.kind === "demo";
		},

		async create() {
			// Stored first: a slow or failing upstream must not hold the lock below.
			const found = await templateTitles();
			const userId = Bun.randomUUIDv7();
			const handle = `demo_${userId.slice(-12)}`;
			await db.transaction(async (tx) => {
				// Creations take turns, so the cap holds and the cast is written once.
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext('demo'))`);
				if ((await tx.$count(userProfile, live())) >= cap) {
					throw new ApiError("CONFLICT", "The demo is busy right now. Browse the catalogue, or sign up.");
				}
				await seedCast(tx, found);
				await tx.insert(user).values({ id: userId, name: "Demo visitor", email: `${userId}@demo.invalid` });
				await tx.insert(userProfile).values({
					userId,
					kind: "demo",
					handle,
					onboardedAt: new Date(now()),
					preferredTypes: ["movie", "tv", "anime"],
					demoExpiresAt: new Date(now() + demoLifeMs),
				});
				await seed(tx, userId, found);
			});
			return { userId, cookies: await startSession(userId) };
		},

		/** Removes run-out sandboxes; every row they own goes with the account. */
		async retain() {
			await db.transaction(async (tx) => {
				const { rows } = await tx.execute<{ mine: boolean }>(
					sql`select pg_try_advisory_xact_lock(hashtext('demo-expiry')) as mine`,
				);
				if (!rows[0]?.mine) return;
				const expired = tx
					.select({ id: userProfile.userId })
					.from(userProfile)
					.where(and(eq(userProfile.kind, "demo"), lte(userProfile.demoExpiresAt, new Date(now()))));
				await tx.delete(user).where(inArray(user.id, expired));
			});
		},
	};
}

export type DemoService = ReturnType<typeof createDemo>;
