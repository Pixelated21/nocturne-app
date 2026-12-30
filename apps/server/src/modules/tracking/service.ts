/** Tracking, episode progress and the library (ARCHITECTURE.md section 4). */
import type { Db } from "@nocturne/db";
import { episodeWatches, seasons, titles, userTitles } from "@nocturne/db/schema/catalog";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";

import { ApiError } from "../../http/errors";
import { forget, recordTracking } from "../activity/record";
import { backdropUrl, posterUrl, type Titles } from "../titles/service";
import { applyTracking, type Change, offersCompletion, type Tracking } from "./rules";
import type {
	ContinueItem,
	LibraryItem,
	LibrarySort,
	LibraryType,
	Status,
	TrackingView,
} from "./types";

export type EpisodeChange =
	| { season: number; episodes: number[]; watched: boolean }
	| { upTo: { season: number; episode: number } };

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Title = typeof titles.$inferSelect;
type Mark = { season: number; episode: number };

type Dependencies = { db: Db; titles: Titles; now?: () => number };

const invalid = (message: string) => new ApiError("VALIDATION", message);

/** Watched episodes that count: specials never count toward completion. */
const watchedCount = sql<number>`(select count(*)::int from ${episodeWatches}
	where ${episodeWatches.userId} = ${userTitles.userId}
	and ${episodeWatches.titleId} = ${userTitles.titleId}
	and ${episodeWatches.seasonNumber} > 0)`;

const ofType = (type?: LibraryType) => {
	if (!type) return undefined;
	if (type === "anime") return eq(titles.isAnime, true);
	return and(eq(titles.mediaType, type), eq(titles.isAnime, false));
};

const orders: Record<LibrarySort, ReturnType<typeof sql>> = {
	updated: sql`${userTitles.updatedAt} desc`,
	name: sql`lower(${titles.name}) asc`,
	rating: sql`coalesce(${userTitles.rating}, 0) desc`,
	released: sql`${titles.releaseDate} desc nulls last`,
};

export function createTracking({ db, titles: catalogue, now = Date.now }: Dependencies) {
	const today = () => new Date(now()).toISOString().slice(0, 10);

	async function findTitle(titleId: string) {
		const [title] = await db.select().from(titles).where(eq(titles.id, titleId));
		if (!title) throw new ApiError("NOT_FOUND", "Not found.");
		return title;
	}

	const owned = (userId: string, titleId: string) =>
		and(eq(userTitles.userId, userId), eq(userTitles.titleId, titleId));

	async function view(userId: string, title: Title): Promise<TrackingView> {
		const [row] = await db.select().from(userTitles).where(owned(userId, title.id));
		if (!row) return { tracking: null, watched: {}, offerCompletion: false };
		const marks = await db
			.select()
			.from(episodeWatches)
			.where(and(eq(episodeWatches.userId, userId), eq(episodeWatches.titleId, title.id)))
			.orderBy(asc(episodeWatches.seasonNumber), asc(episodeWatches.episodeNumber));
		const watched: Record<string, number[]> = {};
		for (const mark of marks) {
			const season = String(mark.seasonNumber);
			watched[season] ??= [];
			watched[season].push(mark.episodeNumber);
		}
		const { status, rating, notes, startedOn, completedOn } = row;
		return {
			tracking: { status, rating, notes, startedOn, completedOn },
			watched,
			offerCompletion: offersCompletion(status, {
				upstreamStatus: title.upstreamStatus,
				episodeCount: title.episodeCount,
				watched: marks.filter((mark) => mark.seasonNumber > 0).length,
			}),
		};
	}

	/** One season's episodes, fetched if the catalogue does not hold them yet. */
	async function episodesOf(title: Title, season: number) {
		if (title.source !== catalogue.source) {
			throw new ApiError("CATALOG_UNAVAILABLE", "Episodes are unavailable right now.");
		}
		const found = await catalogue.season(title.externalId, season);
		if (found.unavailable) {
			throw new ApiError("CATALOG_UNAVAILABLE", "Episodes are unavailable right now.");
		}
		return found.episodes;
	}

	const regularSeasons = async (titleId: string) =>
		db
			.select()
			.from(seasons)
			.where(and(eq(seasons.titleId, titleId), gt(seasons.number, 0)))
			.orderBy(asc(seasons.number));

	async function airedIn(title: Title, numbers: number[]) {
		const marks: Mark[] = [];
		// One at a time: a long series must not burst the upstream.
		for (const season of numbers) {
			for (const episode of await episodesOf(title, season)) {
				if (episode.aired) marks.push({ season, episode: episode.number });
			}
		}
		return marks;
	}

	/**
	 * Creates or locks the tracking row, applies the rules and stores the result.
	 * Two tabs take turns on the row, so neither change is lost.
	 */
	async function write(tx: Tx, userId: string, titleId: string, change: Change & { ifNew?: boolean }) {
		const created = await tx
			.insert(userTitles)
			.values({ userId, titleId, status: "want" })
			.onConflictDoNothing()
			.returning();
		const [row] = await tx.select().from(userTitles).where(owned(userId, titleId)).for("update");
		if (!row) throw new ApiError("CONFLICT", "This title was just removed. Try again.");
		const current: Tracking | null = created.length ? null : row;
		if (change.ifNew && current) return { fillAired: false, previous: current, next: current };
		const { next, fillAired } = applyTracking(current, change, today());
		await tx
			.update(userTitles)
			.set({
				status: next.status,
				rating: next.rating,
				notes: next.notes,
				startedOn: next.startedOn,
				completedOn: next.completedOn,
				updatedAt: new Date(now()),
			})
			.where(owned(userId, titleId));
		return { fillAired, previous: current, next };
	}

	const mark = async (tx: Tx, userId: string, titleId: string, marks: Mark[]) => {
		if (!marks.length) return 0;
		const added = await tx
			.insert(episodeWatches)
			.values(
				marks.map((m) => ({
					userId,
					titleId,
					seasonNumber: m.season,
					episodeNumber: m.episode,
					watchedAt: new Date(now()),
				})),
			)
			.onConflictDoNothing()
			.returning({ episode: episodeWatches.episodeNumber });
		return added.length;
	};

	const itemColumns = {
		title: titles,
		status: userTitles.status,
		rating: userTitles.rating,
		watched: watchedCount,
	};

	const toItem = ({
		title,
		status,
		rating,
		watched,
	}: {
		title: Title;
		status: Status;
		rating: number | null;
		watched: number;
	}): LibraryItem => ({
		titleId: title.id,
		mediaType: title.mediaType,
		tmdbId: title.externalId,
		isAnime: title.isAnime,
		name: title.name,
		poster: posterUrl(title),
		// Unchecked rows may carry lettering; a small still may show it, a stage never does.
		backdrop: backdropUrl(title.source, title.backdropPath),
		releaseDate: title.releaseDate,
		unavailable: title.purgedAt !== null,
		status,
		rating,
		watched,
		total: title.episodeCount,
	});

	async function nextEpisode(userId: string, title: Title): Promise<ContinueItem["next"] | null> {
		const marks = await db
			.select()
			.from(episodeWatches)
			.where(and(eq(episodeWatches.userId, userId), eq(episodeWatches.titleId, title.id)));
		for (const season of await regularSeasons(title.id)) {
			const seen = new Set(
				marks.filter((m) => m.seasonNumber === season.number).map((m) => m.episodeNumber),
			);
			if (seen.size >= season.episodeCount) continue;
			const next = (await episodesOf(title, season.number)).find(
				(e) => e.aired && !seen.has(e.number),
			);
			if (next) {
				const { number, name, runtime } = next;
				return { season: season.number, episode: number, name, runtime };
			}
		}
		return null;
	}

	return {
		async get(userId: string, titleId: string) {
			return view(userId, await findTitle(titleId));
		},

		async set(userId: string, titleId: string, change: Omit<Change, "watched" | "ratedAs"> & { ifNew?: boolean }) {
			const title = await findTitle(titleId);
			// Fetched before the transaction: if it fails, nothing has changed.
			const aired =
				change.status === "completed" && title.mediaType === "tv"
					? await airedIn(
							title,
							(await regularSeasons(titleId)).map((s) => s.number),
						)
					: [];
			await db.transaction(async (tx) => {
				const { fillAired, previous, next } = await write(tx, userId, titleId, {
					...change,
					ratedAs: title.mediaType === "movie" ? "completed" : "watching",
				});
				if (change.ifNew && previous) return;
				if (fillAired) await mark(tx, userId, titleId, aired);
				const { status, rating } = next;
				const moved = !previous || previous.status !== status;
				// A repeated save, or one that only touched the notes, is not news.
				if (moved || (rating !== null && previous.rating !== rating)) {
					// A new entry made by a rating reads "rated", not as a status.
					const rated = !previous && change.status === undefined && rating !== null;
					const action = moved && !rated ? "status" : "rating";
					await recordTracking(tx, userId, titleId, { action, status, rating }, now());
				}
			});
			return view(userId, title);
		},

		async episodes(userId: string, titleId: string, change: EpisodeChange) {
			const title = await findTitle(titleId);
			if (title.mediaType !== "tv") throw invalid("Films have no episodes.");

			if ("watched" in change && !change.watched) {
				await db.transaction(async (tx) => {
					await tx
						.delete(episodeWatches)
						.where(
							and(
								eq(episodeWatches.userId, userId),
								eq(episodeWatches.titleId, titleId),
								eq(episodeWatches.seasonNumber, change.season),
								inArray(episodeWatches.episodeNumber, change.episodes),
							),
						);
					await tx
						.update(userTitles)
						.set({ updatedAt: new Date(now()) })
						.where(owned(userId, titleId));
				});
				return view(userId, title);
			}

			const season = "upTo" in change ? change.upTo.season : change.season;
			const asked = "upTo" in change ? [change.upTo.episode] : change.episodes;
			const aired = (await airedIn(title, [season])).map((m) => m.episode);
			if (!asked.every((number) => aired.includes(number))) {
				throw invalid("That episode has not aired or does not exist.");
			}
			let marks = asked.map((episode) => ({ season, episode }));
			if ("upTo" in change) {
				const { episode } = change.upTo;
				const earlier = (await regularSeasons(titleId))
					.map((s) => s.number)
					.filter((number) => number < season);
				marks = [
					...(await airedIn(title, earlier)),
					...aired.filter((n) => n <= episode).map((n) => ({ season, episode: n })),
				];
			}
			await db.transaction(async (tx) => {
				const { next } = await write(tx, userId, titleId, { watched: true });
				const count = await mark(tx, userId, titleId, marks);
				if (!count) return;
				const episode = Math.max(...asked);
				const data = { action: "episodes" as const, status: next.status, season, episode, count };
				await recordTracking(tx, userId, titleId, data, now());
			});
			return view(userId, title);
		},

		/** Removes the title and, by cascade, its watched episodes. */
		async remove(userId: string, titleId: string): Promise<TrackingView> {
			await db.transaction(async (tx) => {
				await tx.delete(userTitles).where(owned(userId, titleId));
				await forget(tx, userId, titleId, "tracked");
			});
			return { tracking: null, watched: {}, offerCompletion: false };
		},

		async library(
			userId: string,
			{
				status,
				type,
				sort = "updated",
				offset = 0,
				limit = 24,
			}: {
				status?: Status;
				type?: LibraryType;
				sort?: LibrarySort;
				offset?: number;
				limit?: number;
			},
		) {
			const rows = await db
				.select(itemColumns)
				.from(userTitles)
				.innerJoin(titles, eq(titles.id, userTitles.titleId))
				.where(
					and(
						eq(userTitles.userId, userId),
						status && eq(userTitles.status, status),
						ofType(type),
					),
				)
				.orderBy(orders[sort], asc(titles.id))
				.limit(limit + 1)
				.offset(offset);
			return {
				items: rows.slice(0, limit).map(toItem),
				nextCursor: rows.length > limit ? `o${offset + limit}` : null,
			};
		},

		async counts(userId: string, type?: LibraryType) {
			const rows = await db
				.select({ status: userTitles.status, count: sql<number>`count(*)::int` })
				.from(userTitles)
				.innerJoin(titles, eq(titles.id, userTitles.titleId))
				.where(and(eq(userTitles.userId, userId), ofType(type)))
				.groupBy(userTitles.status);
			const counts = { all: 0, want: 0, watching: 0, completed: 0, on_hold: 0, dropped: 0 };
			for (const row of rows) {
				counts[row.status] = row.count;
				counts.all += row.count;
			}
			return counts;
		},

		/** Up to three series in progress, each with its next aired episode. */
		async continueWatching(userId: string) {
			const rows = await db
				.select(itemColumns)
				.from(userTitles)
				.innerJoin(titles, eq(titles.id, userTitles.titleId))
				.where(
					and(
						eq(userTitles.userId, userId),
						eq(userTitles.status, "watching"),
						eq(titles.mediaType, "tv"),
					),
				)
				.orderBy(desc(userTitles.updatedAt), asc(titles.id))
				.limit(16);
			const items: ContinueItem[] = [];
			for (const row of rows) {
				// The home film strip holds eight frames (DESIGN.md).
				if (items.length === 8) break;
				// A series whose episodes cannot be loaded is left out, not guessed.
				const next = await nextEpisode(userId, row.title).catch((error) => {
					if (error instanceof ApiError) return null;
					throw error;
				});
				if (next) items.push({ ...toItem(row), next });
			}
			return { items };
		},
	};
}

export type TrackingService = ReturnType<typeof createTracking>;
